import { createServer as createHttpsServer } from 'node:https';
import { createServer as createHttpServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import { detectLanIps, loadOrCreateCert } from './certs.mjs';
import { LyricsResolver } from './lyrics.mjs';
import { LocalLibrary } from './library.mjs';
import { QQMusicClient } from './qq-client.mjs';
import { UsageMonitor } from './monitor.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WSS_PORT = Number(process.env.WSS_PORT || 17920);
const DASHBOARD_PORT = Number(process.env.DASHBOARD_PORT || 17921);
const CHUNK_BYTES = 192 * 1024;

const CERT_CACHE_FILE = join(__dirname, 'cache', 'tls-cert.json');

let preferredIp = process.env.HOST_IP ? String(process.env.HOST_IP).trim() : '';
let hostIp = '127.0.0.1';
let wssUrl = `wss://127.0.0.1:${WSS_PORT}/ws`;
let fingerprint = '';
let pairingPayload = '';
let qrDataUrl = '';
let certIps = [];
let availableIps = [];
let httpsServer = null;
let netSyncInflight = null;

function listUsableLanIps() {
  const all = detectLanIps();
  const physical = all.filter(x => !x.isVirtual && !x.isLinkLocal);
  if (physical.length > 0) return physical;
  const nonLinkLocal = all.filter(x => !x.isLinkLocal);
  return nonLinkLocal.length > 0 ? nonLinkLocal : all;
}

function buildPairingPayload(ip, fp) {
  return JSON.stringify({
    v: 1,
    type: 'rayneo-lyrics-bridge',
    url: `wss://${ip}:${WSS_PORT}/ws`,
    fp,
    host: ip,
  });
}

async function syncNetworkState(reason = 'poll') {
  if (netSyncInflight) return netSyncInflight;
  netSyncInflight = (async () => {
    const usable = listUsableLanIps();
    const addresses = usable.map(x => x.address);

    let nextIp = '127.0.0.1';
    if (process.env.HOST_IP) {
      nextIp = String(process.env.HOST_IP).trim();
    } else if (preferredIp && addresses.includes(preferredIp)) {
      nextIp = preferredIp;
    } else if (hostIp && hostIp !== '127.0.0.1' && addresses.includes(hostIp)) {
      nextIp = hostIp;
    } else if (addresses.length > 0) {
      nextIp = addresses[0];
    }

    const sanTargets = Array.from(new Set([...addresses, nextIp])).filter(Boolean);
    const certMissingIp = sanTargets.some(ip => !certIps.includes(ip));
    const ipChanged = nextIp !== hostIp;

    availableIps = usable.map(x => ({
      name: x.name,
      address: x.address,
      selected: x.address === nextIp,
    }));

    if (certMissingIp || !fingerprint) {
      const nextCert = await loadOrCreateCert(CERT_CACHE_FILE, sanTargets);
      fingerprint = nextCert.fingerprint;
      certIps = nextCert.ips;
      if (httpsServer) {
        try {
          httpsServer.setSecureContext({ key: nextCert.key, cert: nextCert.cert });
        } catch (err) {
          console.error('[Net] 热替换 TLS 证书失败:', err?.message || err);
        }
      }
      hostIp = nextIp;
      wssUrl = `wss://${hostIp}:${WSS_PORT}/ws`;
      pairingPayload = buildPairingPayload(hostIp, fingerprint);
      qrDataUrl = await QRCode.toDataURL(pairingPayload, { width: 240, margin: 2 });
      console.log(`[Net] 网卡/证书已更新 (${reason}): ${hostIp} | SAN=[${certIps.join(', ')}]`);
      return { key: nextCert.key, cert: nextCert.cert };
    }

    if (ipChanged || !pairingPayload || !qrDataUrl) {
      hostIp = nextIp;
      wssUrl = `wss://${hostIp}:${WSS_PORT}/ws`;
      pairingPayload = buildPairingPayload(hostIp, fingerprint);
      qrDataUrl = await QRCode.toDataURL(pairingPayload, { width: 240, margin: 2 });
      console.log(`[Net] 配对网卡已切换 (${reason}): ${hostIp}`);
    }
    return null;
  })().finally(() => {
    netSyncInflight = null;
  });
  return netSyncInflight;
}

const qqClient = new QQMusicClient(join(__dirname, 'cache', 'qq-session.json'));
const lyricsResolver = new LyricsResolver(join(__dirname, 'cache', 'lyrics'), join(__dirname, 'music'), qqClient);
const library = new LocalLibrary(join(__dirname, 'music'), lyricsResolver);
const monitor = new UsageMonitor();

const initialCert = await syncNetworkState('startup');

const clients = new Set();
let smtcProc = null;
let smtcReady = false;
let lastSmtcHeartbeatMs = Date.now();
let smtcRestartScheduled = false;
let cmdSeq = 0;

let currentTrackKey = '';
let currentState = {
  hasSession: false,
  appId: '',
  title: '',
  artist: '',
  album: '',
  status: 'stopped',
  positionMs: 0,
  durationMs: 0,
  sampledAtMs: Date.now(),
};
let currentLyrics = {
  trackKey: '',
  source: 'none',
  lines: [],
};

let currentMonitor = await monitor.collect();
let lastMonitorSig = '';
let lastMonitorPushMs = 0;

function broadcast(obj) {
  const payload = JSON.stringify(obj);
  for (const ws of clients) {
    if (ws.readyState === 1) {
      ws.send(payload);
    }
  }
}

function sendJson(ws, obj) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(obj));
  }
}

function sendSmtcCommand(action, extra = {}) {
  if (!smtcProc || !smtcProc.stdin.writable) return false;
  const msg = { id: ++cmdSeq, action, ...extra };
  smtcProc.stdin.write(JSON.stringify(msg) + '\n');
  return true;
}

function startSmtcWorker() {
  if (smtcProc) {
    try { smtcProc.kill('SIGKILL'); } catch {}
    smtcProc = null;
  }
  smtcRestartScheduled = false;
  lastSmtcHeartbeatMs = Date.now();
  const scriptPath = join(__dirname, 'smtc-worker.ps1');
  const proc = spawn('powershell.exe', [
    '-MTA',
    '-NoProfile',
    '-ExecutionPolicy', 'Bypass',
    '-File', scriptPath,
    '-PollMs', '400',
  ], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  smtcProc = proc;

  let buf = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', chunk => {
    if (smtcProc !== proc) return;
    lastSmtcHeartbeatMs = Date.now();
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      try {
        handleSmtcMessage(JSON.parse(line));
      } catch {}
    }
  });

  proc.stderr.on('data', err => {
    const s = String(err).trim();
    if (s) console.error('[SMTC stderr]', s);
  });

  proc.on('exit', code => {
    if (smtcProc !== proc) return;
    smtcProc = null;
    smtcReady = false;
    if (!smtcRestartScheduled) {
      smtcRestartScheduled = true;
      console.warn(`[SMTC] worker exited (${code}), restarting in 1.5s...`);
      setTimeout(startSmtcWorker, 1500);
    }
  });
}

function startSmtcWatchdog() {
  setInterval(() => {
    if (!smtcProc) return;
    if (Date.now() - lastSmtcHeartbeatMs > 6000) {
      console.warn('[SMTC] 心跳超时 (>6s)，自动重启监听进程...');
      startSmtcWorker();
    }
  }, 2500);
}

function startMonitorLoop() {
  const poll = async () => {
    try {
      const snap = await monitor.collect();
      currentMonitor = snap;
      const sig = JSON.stringify({
        t: snap.hud.ticker,
        ct: snap.hud.codexTitle,
        cd: snap.hud.codexDetail,
        at: snap.hud.agTitle,
        ad: snap.hud.agDetail,
        clk: snap.clock,
      });
      const now = Date.now();
      if (clients.size > 0 && (sig !== lastMonitorSig || now - lastMonitorPushMs >= 6000)) {
        lastMonitorSig = sig;
        lastMonitorPushMs = now;
        broadcast({ type: 'monitor', monitor: snap });
      }
    } catch {}
  };
  setInterval(() => { void poll(); }, 2000);
}

let lastBroadcastAt = 0;
let lyricsResolveSeq = 0;
let lastResolvedTrackKey = '';
let lastResolvedDurationMs = 0;

function livePlaybackState(st = currentState) {
  if (!st || !st.hasSession) return st;
  let pos = Number(st.positionMs || 0);
  const dur = Number(st.durationMs || 0);
  const now = Date.now();
  if (st.status === 'playing' && st.sampledAtMs > 0) {
    const elapsed = Math.max(0, Math.min(5000, now - Number(st.sampledAtMs)));
    pos += elapsed;
    if (dur > 0 && pos > dur) pos = dur;
  }
  return { ...st, positionMs: Math.round(pos), sampledAtMs: now };
}

async function resolveAndBroadcastLyrics(trackKey, delayMs = 0) {
  const seq = ++lyricsResolveSeq;
  if (delayMs > 0) {
    await new Promise(r => setTimeout(r, delayMs));
  }
  if (seq !== lyricsResolveSeq || currentTrackKey !== trackKey) return;

  const snap = { ...currentState };
  const resolved = await lyricsResolver.resolve({
    title: snap.title,
    artist: snap.artist,
    album: snap.album,
    durationMs: snap.durationMs,
  });
  if (seq !== lyricsResolveSeq || currentTrackKey !== trackKey) return;

  lastResolvedTrackKey = trackKey;
  lastResolvedDurationMs = snap.durationMs;
  currentLyrics = { trackKey, source: resolved.source, lines: resolved.lines };
  console.log(
    `[Lyrics] source=${resolved.source} lines=${resolved.lines.length} dur=${Math.round(snap.durationMs / 1000)}s matched="${resolved.matchedTitle || snap.title}"`,
  );
  // Send fresh compensated playback position alongside lyrics so glasses start on the exact beat
  broadcast({ type: 'playback', state: livePlaybackState(currentState) });
  broadcast({
    type: 'lyrics',
    trackKey,
    title: snap.title,
    artist: snap.artist,
    source: resolved.source,
    lines: resolved.lines,
  });
  lastBroadcastAt = Date.now();
}

async function handleSmtcMessage(msg) {
  if (msg.type === 'ready') {
    smtcReady = true;
    console.log('[SMTC] Windows 媒体控制监听已就绪（请确保 QQ 音乐设置已开启 SMTC）');
    return;
  }
  if (msg.type === 'ack') {
    broadcast({ type: 'control_ack', action: msg.action, ok: msg.ok });
    return;
  }
  if (msg.type !== 'state') return;

  const prev = currentState;
  currentState = {
    hasSession: Boolean(msg.hasSession),
    appId: String(msg.appId || ''),
    title: String(msg.title || ''),
    artist: String(msg.artist || ''),
    album: String(msg.album || ''),
    status: msg.status || 'stopped',
    positionMs: Number(msg.positionMs || 0),
    durationMs: Number(msg.durationMs || 0),
    sampledAtMs: Number(msg.sampledAtMs || Date.now()),
  };

  const trackKey = currentState.title ? `${currentState.title}::${currentState.artist}` : '';
  const trackChanged = trackKey !== currentTrackKey;
  const statusChanged = currentState.status !== prev.status;
  const expectedPrevPos = prev.status === 'playing'
    ? prev.positionMs + Math.max(0, currentState.sampledAtMs - prev.sampledAtMs)
    : prev.positionMs;
  const positionJumped = Math.abs(currentState.positionMs - expectedPrevPos) > 750;
  const periodicSync = Date.now() - lastBroadcastAt >= 2500;

  if (trackChanged) {
    currentTrackKey = trackKey;
    lastResolvedTrackKey = '';
    lastResolvedDurationMs = 0;
    currentLyrics = { trackKey, source: 'loading', lines: [] };
    broadcast({ type: 'playback', state: livePlaybackState(currentState), lyricsLoading: true });
    lastBroadcastAt = Date.now();
    if (trackKey) {
      console.log(`[Track] ${currentState.title} - ${currentState.artist} [${currentState.album || '-'}] dur=${Math.round(currentState.durationMs / 1000)}s (${currentState.appId})`);
      // If duration is missing or looks carried over from the previous song right on track switch, wait 420ms for SMTC EndTime to settle
      const durLooksStale = currentState.durationMs <= 10_000 || (prev.durationMs > 10_000 && currentState.durationMs === prev.durationMs);
      void resolveAndBroadcastLyrics(trackKey, durLooksStale ? 420 : 0);
    }
    return;
  }

  // If SMTC EndTime updated late (>6s difference from what we resolved with), re-resolve with the real track duration!
  if (
    trackKey &&
    lastResolvedTrackKey === trackKey &&
    currentState.durationMs > 10_000 &&
    Math.abs(currentState.durationMs - lastResolvedDurationMs) > 6000
  ) {
    console.log(`[Track] Duration settled ${Math.round(lastResolvedDurationMs / 1000)}s -> ${Math.round(currentState.durationMs / 1000)}s, re-matching lyrics`);
    void resolveAndBroadcastLyrics(trackKey, 0);
  }

  if (statusChanged || positionJumped || periodicSync) {
    broadcast({ type: 'playback', state: livePlaybackState(currentState) });
    lastBroadcastAt = Date.now();
  }
}

async function streamTrackOverWss(ws, reqId, bundle) {
  const { meta, bytes, lines } = bundle;
  const totalChunks = Math.max(1, Math.ceil(bytes.length / CHUNK_BYTES));
  sendJson(ws, { type: 'track_sync_start', reqId, meta, lines, totalBytes: bytes.length, totalChunks });
  for (let i = 0; i < totalChunks; i++) {
    if (ws.readyState !== 1) return;
    const slice = bytes.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES);
    sendJson(ws, { type: 'track_sync_chunk', reqId, id: meta.id, index: i, totalChunks, dataBase64: slice.toString('base64') });
    await new Promise(r => setTimeout(r, 15));
  }
  sendJson(ws, { type: 'track_sync_done', reqId, id: meta.id, meta });
}

async function handleClientMessage(ws, raw) {
  let msg;
  try {
    msg = JSON.parse(String(raw));
  } catch {
    return;
  }

  const reqId = msg.reqId || '';

  switch (msg.type) {
    case 'ping':
      sendJson(ws, { type: 'pong', now: Date.now() });
      break;

    case 'control':
      if (['next', 'prev', 'toggle', 'play', 'pause', 'seek'].includes(msg.action)) {
        const ok = sendSmtcCommand(msg.action, msg.positionMs !== undefined ? { positionMs: msg.positionMs } : {});
        if (!ok) sendJson(ws, { type: 'control_ack', action: msg.action, ok: false, reason: 'worker_unavailable' });
      }
      break;

    case 'request_state':
      currentMonitor = await monitor.collect();
      sendJson(ws, {
        type: 'hello',
        host: hostIp,
        qqLoggedIn: qqClient.getStatus().loggedIn,
        qqUin: qqClient.getStatus().uin,
        state: livePlaybackState(currentState),
        lyrics: currentLyrics,
        monitor: currentMonitor,
      });
      break;

    case 'request_monitor':
      currentMonitor = await monitor.collect(true);
      sendJson(ws, { type: 'monitor', reqId, monitor: currentMonitor });
      break;

    case 'qq_playlists':
      try {
        const playlists = await qqClient.getPlaylists();
        sendJson(ws, { type: 'qq_playlists_result', reqId, loggedIn: qqClient.getStatus().loggedIn, playlists });
      } catch (err) {
        sendJson(ws, { type: 'error', reqId, message: err?.message || '获取 QQ 歌单失败' });
      }
      break;

    case 'qq_playlist_tracks':
      try {
        const detail = await qqClient.getPlaylistTracks(msg.disstid);
        sendJson(ws, { type: 'qq_playlist_tracks_result', reqId, disstid: String(msg.disstid || ''), name: detail.name, tracks: detail.tracks });
      } catch (err) {
        sendJson(ws, { type: 'error', reqId, message: err?.message || '获取歌单歌曲失败' });
      }
      break;

    case 'qq_sync_track':
      try {
        const bundle = await qqClient.downloadTrackForPhone({
          songmid: msg.songmid,
          mediaMid: msg.mediaMid,
          title: msg.title,
          artist: msg.artist,
          durationMs: msg.durationMs,
        });
        await streamTrackOverWss(ws, reqId, bundle);
      } catch (err) {
        sendJson(ws, { type: 'track_sync_error', reqId, id: msg.songmid, message: err?.message || '同步歌曲失败' });
      }
      break;

    case 'library_list':
      sendJson(ws, { type: 'library_list_result', reqId, tracks: library.listPublic() });
      break;

    case 'library_sync_track':
      try {
        const bundle = await library.loadTrackBundle(msg.id);
        if (!bundle) {
          sendJson(ws, { type: 'track_sync_error', reqId, id: msg.id, message: '找不到本地音频文件' });
          return;
        }
        await streamTrackOverWss(ws, reqId, bundle);
      } catch (err) {
        sendJson(ws, { type: 'track_sync_error', reqId, id: msg.id, message: err?.message || '同步本地歌曲失败' });
      }
      break;
  }
}

// 1. WSS Server for RayNeo iO rApp (pinned EC P-256 TLS, hot-reloads SAN on Wi-Fi switch!)
httpsServer = createHttpsServer({ key: initialCert.key, cert: initialCert.cert }, (_req, res) => {
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ ok: true, service: 'rayneo-hud-monitor-bridge', ws: wssUrl, hostIp, certIps }));
});

const wss = new WebSocketServer({ server: httpsServer, path: '/ws', maxPayload: 2 * 1024 * 1024 });

wss.on('connection', async ws => {
  clients.add(ws);
  console.log(`[WSS] 眼镜/手机端已连接 (在线: ${clients.size})`);
  currentMonitor = await monitor.collect();
  sendJson(ws, {
    type: 'hello',
    host: hostIp,
    qqLoggedIn: qqClient.getStatus().loggedIn,
    qqUin: qqClient.getStatus().uin,
    state: livePlaybackState(currentState),
    lyrics: currentLyrics,
    monitor: currentMonitor,
  });

  ws.on('message', data => { void handleClientMessage(ws, data); });
  ws.on('close', () => {
    clients.delete(ws);
    console.log(`[WSS] 客户端已断开 (在线: ${clients.size})`);
  });
});

// 2. Local PC Control & Monitor Dashboard (127.0.0.1 only)

function readBody(req) {
  return new Promise((resolve, reject) => {
    let text = '';
    req.setEncoding('utf8');
    req.on('data', c => { text += c; if (text.length > 256 * 1024) req.destroy(); });
    req.on('end', () => {
      try { resolve(text ? JSON.parse(text) : {}); } catch { resolve({}); }
    });
    req.on('error', reject);
  });
}

function dashboardHtml() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>雷鸟 iO · 歌词 &amp; Codex / Antigravity 进度额度看板</title>
<style>
  :root { --bg:#090d11; --card:#121820; --line:#212d38; --text:#eef4f8; --muted:#899ba8; --accent:#02d693; --purple:#8f7cff; --warn:#f0b84c; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Microsoft YaHei",sans-serif; background:var(--bg); color:var(--text); padding:22px; }
  .wrap { max-width:1020px; margin:0 auto; display:grid; grid-template-columns:1fr 1fr; gap:18px; }
  @media (max-width:820px){ .wrap{ grid-template-columns:1fr; } }
  .card { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:18px; }
  .full { grid-column:1/-1; }
  h1 { grid-column:1/-1; margin:0 0 4px; font-size:21px; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px; }
  h2 { margin:0 0 10px; font-size:15px; color:var(--accent); display:flex; align-items:center; justify-content:space-between; }
  .sub { color:var(--muted); font-size:13px; line-height:1.55; }
  .qr { background:#fff; padding:10px; border-radius:10px; width:210px; height:210px; display:block; margin:12px auto; }
  code { background:#0a0f14; border:1px solid var(--line); border-radius:8px; padding:8px; display:block; word-break:break-all; font-size:12px; color:#b6f7e0; }
  .row { display:flex; gap:8px; flex-wrap:wrap; margin-top:10px; align-items:center; }
  button { background:#1b2530; color:var(--text); border:1px solid var(--line); border-radius:8px; padding:8px 13px; cursor:pointer; font-size:13px; }
  button.primary { background:var(--accent); color:#042017; border:none; font-weight:600; }
  .badge { display:inline-block; padding:3px 10px; border-radius:999px; font-size:12px; background:#102922; color:var(--accent); }
  .badge.warn { background:#2a2210; color:var(--warn); }
  .badge.purple { background:#1e1938; color:#c8baff; }
  .bar-bg { width:100%; height:10px; background:#0b1016; border-radius:999px; overflow:hidden; margin:6px 0 10px; border:1px solid #1d2934; }
  .bar-fill { height:100%; background:var(--accent); transition:width 0.3s; }
  .bar-fill.purple { background:var(--purple); }
  .bar-fill.warn { background:var(--warn); }
  .lyric-box { background:#070a0e; border:1px solid var(--line); border-radius:10px; padding:14px; min-height:108px; display:flex; flex-direction:column; justify-content:center; align-items:center; text-align:center; margin-top:10px; }
  .lyric-main { font-size:19px; font-weight:600; color:#fff; }
  .lyric-sub { font-size:13px; color:var(--muted); margin-top:6px; }
  .list { margin-top:10px; background:#0a0f14; border:1px solid var(--line); border-radius:10px; }
  .item { padding:8px 11px; border-bottom:1px solid #1a242e; font-size:13px; display:flex; justify-content:space-between; gap:8px; }
  .item:last-child { border-bottom:none; }
  .metric-row { display:flex; justify-content:space-between; font-size:13px; margin-top:6px; }
</style>
</head>
<body>
<div class="wrap">
  <h1>
    <span>雷鸟 iO · 歌词 + Codex &amp; Antigravity 抬头看板</span>
    <span class="badge" id="connBadge">连接中...</span>
  </h1>

  <div class="card">
    <h2>
      <span>Codex 实时进度 &amp; 额度</span>
      <span class="badge" id="codexRunBadge">读取中</span>
    </h2>
    <div class="sub" id="codexTitle">正在读取 ~/.codex/sessions ...</div>
    <div class="metric-row"><span id="codex5hLabel">5 小时额度</span><b id="codex5hVal">--%</b></div>
    <div class="bar-bg"><div class="bar-fill" id="codex5hBar" style="width:0%"></div></div>
    <div class="metric-row"><span id="codex7dLabel">7 天额度</span><b id="codex7dVal">--%</b></div>
    <div class="bar-bg"><div class="bar-fill purple" id="codex7dBar" style="width:0%"></div></div>
    <div class="sub" id="codexCtx">上下文：--</div>
    <div class="list" id="codexList"></div>
  </div>

  <div class="card">
    <h2>
      <span>Antigravity 实时进度 &amp; 额度</span>
      <span class="badge purple" id="agRunBadge">读取中</span>
    </h2>
    <div class="sub" id="agTitle">正在读取 Antigravity 会话...</div>
    <div class="metric-row"><span id="ag5hLabel">Gemini 5 小时额度</span><b id="ag5hVal">--%</b></div>
    <div class="bar-bg"><div class="bar-fill" id="ag5hBar" style="width:0%"></div></div>
    <div class="metric-row"><span id="ag7dLabel">Gemini 7 天额度</span><b id="ag7dVal">--%</b></div>
    <div class="bar-bg"><div class="bar-fill purple" id="ag7dBar" style="width:0%"></div></div>
    <div class="metric-row" style="margin-top:8px;"><span>今日累计调用</span><b id="agTodayVal">--</b></div>
    <div class="sub" style="margin-top:4px;font-size:12px;" id="agQuotaNote"></div>
    <div class="list" id="agList"></div>
  </div>

  <div class="card">
    <h2>QQ 音乐同步（Windows SMTC）</h2>
    <div class="sub" id="trackMeta">等待 QQ 音乐播放...（请在设置→常规中开启 SMTC）</div>
    <div class="lyric-box">
      <div class="lyric-main" id="lrcMain">— 等待播放 —</div>
      <div class="lyric-sub" id="lrcSub">耳机直连电脑，眼镜同步歌词 + 底部状态条</div>
    </div>
    <div class="row">
      <button onclick="ctrl('prev')">⏮ 上一首</button>
      <button class="primary" onclick="ctrl('toggle')">⏯ 播放 / 暂停</button>
      <button onclick="ctrl('next')">⏭ 下一首</button>
    </div>
  </div>

  <div class="card">
    <h2>扫码配对雷鸟 iO / iPhone</h2>
    <div class="sub">手机 rApp 切到「连电脑」→ 点<b>扫码连电脑</b>（切 Wi-Fi 后 3 秒内自动换码）：</div>
    <div class="row" id="nicRow"></div>
    <img class="qr" id="qrImg" src="${qrDataUrl}" alt="Pairing QR" />
    <code id="pairText">${pairingPayload}</code>
    <div class="row">
      <button class="primary" onclick="copyPair()">复制配对文本</button>
      <button onclick="refreshNet()">刷新网络</button>
      <span class="sub" id="copyHint"></span>
    </div>
  </div>
</div>

<script>
let lastPairPayload = '';
function copyPair() {
  navigator.clipboard.writeText(document.getElementById('pairText').textContent);
  document.getElementById('copyHint').textContent = '已复制';
}
async function selectIp(ip) {
  await fetch('/api/select-ip', { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({ip}) });
  refreshStatus();
}
async function refreshNet() {
  await fetch('/api/refresh-network', { method:'POST' });
  refreshStatus();
}
async function ctrl(action) {
  await fetch('/api/control', { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({action}) });
}
function esc(s) {
  return String(s || '').replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
}
function fmtTok(n) {
  if (n >= 1000000) return (n/1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n/1000).toFixed(1) + 'K';
  return String(n || 0);
}
function pickActiveLine(lines, posMs) {
  if (!lines || !lines.length) return { cur: '— 暂无同步歌词 —', sub: '' };
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].timeMs <= posMs + 150) idx = i; else break;
  }
  const cur = lines[idx];
  const next = lines[idx + 1];
  return { cur: cur.text, sub: cur.trans || (next ? next.text : '') };
}
async function refreshStatus() {
  try {
    const r = await (await fetch('/api/status')).json();
    document.getElementById('connBadge').textContent = '已连眼镜/手机: ' + r.clients + ' · SMTC: ' + (r.smtcReady ? '就绪' : '启动中');

    // Dynamic QR & Multi-NIC chips
    if (r.pairingPayload && r.pairingPayload !== lastPairPayload) {
      lastPairPayload = r.pairingPayload;
      document.getElementById('pairText').textContent = r.pairingPayload;
      const qrRes = await (await fetch('/api/qr')).json();
      if (qrRes.qrDataUrl) document.getElementById('qrImg').src = qrRes.qrDataUrl;
    }
    if (Array.isArray(r.availableIps)) {
      document.getElementById('nicRow').innerHTML = r.availableIps.map(n =>
        '<button class="' + (n.selected ? 'primary' : '') + '" onclick="selectIp(\\'' + esc(n.address) + '\\')">' + esc(n.name) + ' · ' + esc(n.address) + '</button>'
      ).join('');
    }

    // Lyrics
    const s = r.state;
    if (s.hasSession && s.title) {
      let livePos = Number(s.positionMs || 0);
      if (s.status === 'playing' && s.sampledAtMs) {
        livePos += Math.max(0, Date.now() - Number(s.sampledAtMs));
        if (s.durationMs > 0 && livePos > s.durationMs) livePos = s.durationMs;
      }
      const mm = ms => { const t = Math.floor(ms/1000); return String(Math.floor(t/60)).padStart(2,'0') + ':' + String(t%60).padStart(2,'0'); };
      document.getElementById('trackMeta').textContent = (s.status === 'playing' ? '▶ ' : '⏸ ') + s.title + ' - ' + s.artist + ' [' + mm(livePos) + ' / ' + mm(s.durationMs) + '] · 词源: ' + (r.lyrics?.source || 'none');
      const line = pickActiveLine(r.lyrics.lines, livePos);
      document.getElementById('lrcMain').textContent = line.cur;
      document.getElementById('lrcSub').textContent = line.sub || ' ';
    } else {
      document.getElementById('trackMeta').textContent = '未检测到播放会话（请打开 QQ 音乐播放歌曲，并在设置勾选 SMTC）';
      document.getElementById('lrcMain').textContent = '— 等待播放 —';
      document.getElementById('lrcSub').textContent = r.monitor?.hud?.ticker || '';
    }

    // Codex
    const c = r.monitor?.codex;
    if (c) {
      const cb = document.getElementById('codexRunBadge');
      cb.textContent = c.running ? ('运行中 · ' + c.stage) : ('空闲' + (c.planType ? ' · ' + c.planType : ''));
      cb.className = c.running ? 'badge' : 'badge warn';
      document.getElementById('codexTitle').textContent = r.monitor.hud.codexTitle;
      if (c.primary) {
        document.getElementById('codex5hLabel').textContent = '5 小时额度（' + c.primary.resetInText + '后重置）';
        document.getElementById('codex5hVal').textContent = '剩 ' + c.primary.remainingPercent + '%（已用 ' + c.primary.usedPercent + '%）';
        const b5 = document.getElementById('codex5hBar');
        b5.style.width = c.primary.remainingPercent + '%';
        b5.className = c.primary.remainingPercent <= 20 ? 'bar-fill warn' : 'bar-fill';
      }
      if (c.secondary) {
        document.getElementById('codex7dLabel').textContent = '7 天额度（' + c.secondary.resetInText + '后重置）';
        document.getElementById('codex7dVal').textContent = '剩 ' + c.secondary.remainingPercent + '%（已用 ' + c.secondary.usedPercent + '%）';
        document.getElementById('codex7dBar').style.width = c.secondary.remainingPercent + '%';
      }
      const act = c.activeSession;
      document.getElementById('codexCtx').textContent = act
        ? ('当前上下文：' + fmtTok(act.ctxUsed) + ' / ' + fmtTok(act.ctxWindow) + ' (' + act.ctxPct + '%) · 累计 ' + fmtTok(act.totalTokens))
        : '暂无会话';
      document.getElementById('codexList').innerHTML = (c.sessions || []).map(x =>
        '<div class="item"><span>' + (x.running ? '▶ ' : '· ') + esc(x.title) + '</span><span class="sub">' + esc(x.stage) + ' · CTX ' + x.ctxPct + '%</span></div>'
      ).join('') || '<div class="item sub">暂无会话记录</div>';
    }

    // Antigravity
    const a = r.monitor?.antigravity;
    if (a) {
      const ab = document.getElementById('agRunBadge');
      ab.textContent = a.running ? ('运行中 (' + a.runningCount + ')') : '全部空闲';
      ab.className = a.running ? 'badge' : 'badge purple';
      document.getElementById('agTitle').textContent = r.monitor.hud.agTitle;
      if (a.primary) {
        document.getElementById('ag5hLabel').textContent = 'Gemini 5 小时额度' + (a.primary.resetInText ? '（' + a.primary.resetInText + '后重置）' : '');
        document.getElementById('ag5hVal').textContent = '剩 ' + a.primary.remainingPercent + '%（已用 ' + a.primary.usedPercent + '%）';
        const ab5 = document.getElementById('ag5hBar');
        ab5.style.width = a.primary.remainingPercent + '%';
        ab5.className = a.primary.remainingPercent <= 20 ? 'bar-fill warn' : 'bar-fill';
      } else {
        document.getElementById('ag5hLabel').textContent = 'Gemini 5 小时额度';
        document.getElementById('ag5hVal').textContent = '未安装 agy CLI';
        document.getElementById('ag5hBar').style.width = '0%';
      }
      if (a.secondary) {
        document.getElementById('ag7dLabel').textContent = 'Gemini 7 天额度' + (a.secondary.resetInText ? '（' + a.secondary.resetInText + '后重置）' : '');
        document.getElementById('ag7dVal').textContent = '剩 ' + a.secondary.remainingPercent + '%（已用 ' + a.secondary.usedPercent + '%）';
        document.getElementById('ag7dBar').style.width = a.secondary.remainingPercent + '%';
      } else {
        document.getElementById('ag7dLabel').textContent = 'Gemini 7 天额度';
        document.getElementById('ag7dVal').textContent = '暂无数据';
        document.getElementById('ag7dBar').style.width = '0%';
      }
      document.getElementById('agTodayVal').textContent = a.todayTurns + ' 轮 · 输出 ' + fmtTok(a.todayOutputTokens) + ' tokens';
      document.getElementById('agQuotaNote').textContent = a.quotaNote || '';
      document.getElementById('agList').innerHTML = (a.conversations || []).map(x =>
        '<div class="item"><span>' + (x.running ? '▶ ' : '✓ ') + esc(x.title) + '</span><span class="sub">' + esc(x.model) + ' · 第' + x.stepIndex + '步 · ' + esc(x.lastTool) + '</span></div>'
      ).join('') || '<div class="item sub">未检测到活跃对话</div>';
    }
  } catch {}
}
setInterval(refreshStatus, 600);
refreshStatus();
</script>
</body>
</html>`;
}

const dashboardServer = createHttpServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${DASHBOARD_PORT}`);
  const send = (status, data, contentType = 'application/json; charset=utf-8') => {
    res.writeHead(status, { 'content-type': contentType, 'cache-control': 'no-store' });
    res.end(typeof data === 'string' ? data : JSON.stringify(data));
  };

  if (req.method === 'GET' && url.pathname === '/') {
    return send(200, dashboardHtml(), 'text/html; charset=utf-8');
  }
  if (req.method === 'GET' && url.pathname === '/api/status') {
    return send(200, {
      clients: clients.size,
      smtcReady,
      hostIp,
      wssUrl,
      fingerprint,
      pairingPayload,
      availableIps,
      certIps,
      state: currentState,
      lyrics: currentLyrics,
      monitor: currentMonitor,
      qq: qqClient.getStatus(),
      localTracksCount: library.listPublic().length,
    });
  }
  if (req.method === 'GET' && url.pathname === '/api/qr') {
    return send(200, { qrDataUrl, pairingPayload, hostIp, wssUrl, availableIps });
  }
  if (req.method === 'POST' && url.pathname === '/api/select-ip') {
    const body = await readBody(req);
    const ip = String(body.ip || '').trim();
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
      preferredIp = ip;
      await syncNetworkState('user-select');
    }
    return send(200, { ok: true, hostIp, wssUrl, pairingPayload, availableIps });
  }
  if (req.method === 'POST' && url.pathname === '/api/refresh-network') {
    await syncNetworkState('manual-refresh');
    return send(200, { ok: true, hostIp, wssUrl, pairingPayload, availableIps });
  }
  if (req.method === 'POST' && url.pathname === '/api/control') {
    const body = await readBody(req);
    const ok = sendSmtcCommand(body.action, body);
    return send(200, { ok });
  }
  send(404, { error: 'not_found' });
});

httpsServer.listen(WSS_PORT, '0.0.0.0', () => {
  console.log('======================================================');
  console.log('  雷鸟 iO · 歌词 + Codex/Antigravity 看板桥接已启动');
  console.log('======================================================');
  console.log(`  WSS 地址 : ${wssUrl}`);
  console.log(`  证书指纹 : ${fingerprint}`);
  console.log(`  配对看板 : http://127.0.0.1:${DASHBOARD_PORT}/`);
  console.log('  配对文本 :');
  console.log(`  ${pairingPayload}`);
  console.log('======================================================');
});

dashboardServer.listen(DASHBOARD_PORT, '127.0.0.1', () => {
  if (!process.env.NO_OPEN) {
    spawn('cmd', ['/c', 'start', '', `http://127.0.0.1:${DASHBOARD_PORT}/`], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref();
  }
});

startSmtcWorker();
startSmtcWatchdog();
startMonitorLoop();
setInterval(() => { void syncNetworkState('poll'); }, 3000);

import { execFile } from 'node:child_process';
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { homedir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';

function readTailUtf8(filePath, maxBytes = 196 * 1024) {
  let fd;
  try {
    const st = statSync(filePath);
    if (st.size === 0) return '';
    const start = Math.max(0, st.size - maxBytes);
    const len = st.size - start;
    const buf = Buffer.allocUnsafe(len);
    fd = openSync(filePath, 'r');
    const bytesRead = readSync(fd, buf, 0, len, start);
    return buf.subarray(0, bytesRead).toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
}

function readHeadLine(filePath, maxBytes = 8192) {
  let fd;
  try {
    const st = statSync(filePath);
    if (st.size === 0) return '';
    const len = Math.min(st.size, maxBytes);
    const buf = Buffer.allocUnsafe(len);
    fd = openSync(filePath, 'r');
    const bytesRead = readSync(fd, buf, 0, len, 0);
    const str = buf.subarray(0, bytesRead).toString('utf8');
    const nl = str.indexOf('\n');
    return nl >= 0 ? str.slice(0, nl) : str;
  } catch {
    return '';
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
}

export function formatTokens(n) {
  const v = Number(n || 0);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
  return String(v);
}

export function formatResetCountdown(epochSec, nowMs = Date.now()) {
  if (!epochSec || !Number.isFinite(epochSec)) return '';
  const diffSec = Math.round(epochSec - nowMs / 1000);
  if (diffSec <= 0) return '已重置';
  const mins = Math.floor(diffSec / 60);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days >= 1) {
    const remH = hours % 24;
    return `${days}天${remH > 0 ? remH + 'h' : ''}`;
  }
  if (hours >= 1) {
    const remM = mins % 60;
    return `${hours}h${remM > 0 ? remM + 'm' : ''}`;
  }
  return `${Math.max(1, mins)}m`;
}

function formatModelShort(model) {
  const m = String(model || '').toLowerCase();
  if (!m) return 'Gemini';
  if (m.includes('neon')) return m.includes('xhigh') ? 'Neon-X' : 'Neon';
  if (m.includes('carbon')) return 'Carbon';
  if (m.includes('hydrogen')) return 'Hydrogen';
  if (m.includes('flash')) return 'Flash';
  if (m.includes('pro')) return 'Pro';
  return String(model).slice(0, 14);
}

function formatClockTime(ms = Date.now()) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function findRolloutFiles(rootDir, out = []) {
  if (!existsSync(rootDir)) return out;
  let entries;
  try {
    entries = readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(rootDir, e.name);
    if (e.isDirectory()) {
      findRolloutFiles(p, out);
    } else if (e.name.startsWith('rollout-') && e.name.endsWith('.jsonl')) {
      try {
        const st = statSync(p);
        out.push({ path: p, mtimeMs: st.mtimeMs, size: st.size });
      } catch {}
    }
  }
  return out;
}

function loadCodexSessionTitles(codexDir) {
  const map = new Map();
  const idxPath = join(codexDir, 'session_index.jsonl');
  if (!existsSync(idxPath)) return map;
  try {
    const text = readTailUtf8(idxPath, 256 * 1024);
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        if (obj.id && obj.thread_name) {
          map.set(String(obj.id), String(obj.thread_name));
        }
      } catch {}
    }
  } catch {}
  return map;
}

function describeCodexEvent(evType) {
  switch (evType) {
    case 'task_started': return '开始执行';
    case 'agent_reasoning':
    case 'agent_reasoning_delta': return '深度思考中';
    case 'exec_command_begin': return '执行终端命令';
    case 'patch_apply_begin': return '修改代码文件';
    case 'mcp_tool_call_begin': return '调用 MCP 工具';
    case 'web_search_begin': return '联网搜索中';
    case 'task_complete': return '已完成';
    case 'turn_aborted': return '已中止';
    default: return '运行中';
  }
}

function inspectCodexRollout(fileInfo, titleMap, nowMs) {
  const fname = basename(fileInfo.path);
  const uuidMatch = fname.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  let sessionId = uuidMatch ? uuidMatch[0] : '';
  let cwd = '';
  const head = readHeadLine(fileInfo.path, 4096);
  if (head) {
    if (!sessionId) {
      const idM = head.match(/"session_id"\s*:\s*"([^"]+)"/) || head.match(/"id"\s*:\s*"([^"]+)"/);
      if (idM) sessionId = idM[1];
    }
    const cwdM = head.match(/"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    if (cwdM) {
      try { cwd = JSON.parse(`"${cwdM[1]}"`); } catch { cwd = cwdM[1]; }
    }
  }

  const tail = readTailUtf8(fileInfo.path, 256 * 1024);
  const lines = tail.split('\n');
  let rateLimits = null;
  let tokenInfo = null;
  let lastMeaningfulEvent = '';
  let lastEventTimestampMs = fileInfo.mtimeMs;

  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line || !line.startsWith('{')) continue;
    try {
      const obj = JSON.parse(line);
      if (obj.type !== 'event_msg' || !obj.payload) continue;
      const pType = String(obj.payload.type || '');

      if (pType === 'token_count') {
        if (!rateLimits && obj.payload.rate_limits) rateLimits = obj.payload.rate_limits;
        if (!tokenInfo && obj.payload.info) tokenInfo = obj.payload.info;
      }

      if (
        !lastMeaningfulEvent &&
        pType &&
        pType !== 'token_count' &&
        pType !== 'thread_settings_applied' &&
        pType !== 'item_completed'
      ) {
        lastMeaningfulEvent = pType;
        if (obj.timestamp) {
          const parsed = Date.parse(obj.timestamp);
          if (Number.isFinite(parsed)) lastEventTimestampMs = parsed;
        }
      }

      if (rateLimits && tokenInfo && lastMeaningfulEvent) break;
    } catch {}
  }

  const isTerminal = lastMeaningfulEvent === 'task_complete' || lastMeaningfulEvent === 'turn_aborted';
  const staleSec = Math.max(0, Math.round((nowMs - fileInfo.mtimeMs) / 1000));
  // Active if latest event is non-terminal and file was touched within last 10 minutes
  const running = !isTerminal && Boolean(lastMeaningfulEvent) && staleSec < 600;

  const projectName = cwd ? basename(cwd) : '';
  const title = titleMap.get(sessionId) || projectName || 'Codex 会话';

  const ctxUsed = Number(tokenInfo?.last_token_usage?.total_tokens || 0);
  const ctxWindow = Number(tokenInfo?.model_context_window || 0);
  const ctxPct = ctxWindow > 0 ? Math.min(100, Math.round((ctxUsed / ctxWindow) * 100)) : 0;

  return {
    id: sessionId || basename(fileInfo.path),
    title,
    project: projectName,
    running,
    stage: running ? describeCodexEvent(lastMeaningfulEvent) : (lastMeaningfulEvent === 'turn_aborted' ? '已中止' : '空闲'),
    updatedAtMs: fileInfo.mtimeMs,
    ctxUsed,
    ctxWindow,
    ctxPct,
    totalTokens: Number(tokenInfo?.total_token_usage?.total_tokens || 0),
    rateLimits,
    lastEventTimestampMs,
  };
}

function collectCodexStatus(nowMs = Date.now()) {
  const codexDir = join(homedir(), '.codex');
  if (!existsSync(codexDir)) {
    return {
      available: false,
      running: false,
      runningCount: 0,
      stage: '未检测到 ~/.codex',
      planType: '',
      primary: null,
      secondary: null,
      activeSession: null,
      sessions: [],
    };
  }

  const titleMap = loadCodexSessionTitles(codexDir);
  const files = findRolloutFiles(join(codexDir, 'sessions')).sort((a, b) => b.mtimeMs - a.mtimeMs);
  const inspected = files.slice(0, 6).map(f => inspectCodexRollout(f, titleMap, nowMs));

  let bestRate = null;
  for (const s of inspected) {
    if (s.rateLimits && (s.rateLimits.primary || s.rateLimits.secondary)) {
      bestRate = s.rateLimits;
      break;
    }
  }

  const runningSessions = inspected.filter(s => s.running);
  const active = runningSessions[0] || inspected[0] || null;

  const parseWindow = w => {
    if (!w) return null;
    const used = Math.max(0, Math.min(100, Math.round(Number(w.used_percent || 0))));
    const resetsAt = Number(w.resets_at || 0);
    const expired = resetsAt > 0 && resetsAt * 1000 <= nowMs;
    const effectiveUsed = expired ? 0 : used;
    return {
      usedPercent: effectiveUsed,
      remainingPercent: Math.max(0, 100 - effectiveUsed),
      windowMinutes: Number(w.window_minutes || 0),
      resetsAt,
      resetInText: formatResetCountdown(resetsAt, nowMs),
    };
  };

  return {
    available: true,
    running: runningSessions.length > 0,
    runningCount: runningSessions.length,
    stage: active ? active.stage : '空闲',
    planType: String(bestRate?.plan_type || ''),
    primary: parseWindow(bestRate?.primary),
    secondary: parseWindow(bestRate?.secondary),
    activeSession: active
      ? {
          id: active.id,
          title: active.title,
          project: active.project,
          running: active.running,
          stage: active.stage,
          ctxUsed: active.ctxUsed,
          ctxWindow: active.ctxWindow,
          ctxPct: active.ctxPct,
          totalTokens: active.totalTokens,
          updatedAtMs: active.updatedAtMs,
        }
      : null,
    sessions: inspected.slice(0, 4).map(s => ({
      id: s.id,
      title: s.title,
      project: s.project,
      running: s.running,
      stage: s.stage,
      ctxPct: s.ctxPct,
      updatedAtMs: s.updatedAtMs,
    })),
  };
}

function inspectTranscriptTail(brainDir, convId, todayStartMs) {
  const tpath = join(brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
  if (!existsSync(tpath)) return null;
  let mtimeMs = 0;
  try {
    mtimeMs = statSync(tpath).mtimeMs;
  } catch {
    return null;
  }
  const tail = readTailUtf8(tpath, 160 * 1024);
  const lines = tail.split('\n');
  let stepIndex = 0;
  let model = '';
  let lastTool = '';
  let lastStatus = '';
  let lastInputTokens = 0;
  let lastCacheTokens = 0;
  let lastOutputTokens = 0;
  let todayTurns = 0;
  let todayOutputTokens = 0;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || !line.startsWith('{')) continue;
    try {
      const o = JSON.parse(line);
      if (typeof o.step_index === 'number' && o.step_index > stepIndex) {
        stepIndex = o.step_index;
      }
      if (o.status) lastStatus = String(o.status);
      if (o.type === 'PLANNER_RESPONSE') {
        if (o.model) model = String(o.model);
        if (typeof o.input_tokens === 'number') lastInputTokens = o.input_tokens;
        if (typeof o.cache_read_tokens === 'number') lastCacheTokens = o.cache_read_tokens;
        if (typeof o.output_tokens === 'number') lastOutputTokens = o.output_tokens;
        if (Array.isArray(o.tool_calls) && o.tool_calls.length > 0) {
          lastTool = String(o.tool_calls[o.tool_calls.length - 1]?.name || '');
        } else {
          lastTool = '回复中';
        }
        const ts = o.created_at ? Date.parse(o.created_at) : 0;
        if (ts >= todayStartMs) {
          todayTurns += 1;
          todayOutputTokens += Number(o.output_tokens || 0);
        }
      }
    } catch {}
  }

  return {
    mtimeMs,
    stepIndex,
    model,
    modelShort: formatModelShort(model),
    lastTool,
    lastStatus,
    contextTokens: lastInputTokens + lastCacheTokens,
    lastOutputTokens,
    todayTurns,
    todayOutputTokens,
  };
}

async function fetchAntigravityListFromApi() {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !csrf) return null;
  try {
    const res = await fetch(`http://${addr}/product.v1.ConversationService/ListConversations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify({ pageSize: 12, includeArchived: false }),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data.conversations) ? data.conversations : [];
  } catch {
    return null;
  }
}

function loadAntigravityLocalMeta(agRoot) {
  const map = new Map();

  // 1. Read conversation_summaries.db (read-only) for titles & run status
  const dbPath = join(agRoot, 'conversation_summaries.db');
  if (existsSync(dbPath)) {
    let db;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const rows = db
        .prepare('SELECT conversation_id, title, status, step_count FROM conversation_summaries ORDER BY last_modified_time DESC LIMIT 40')
        .all();
      for (const r of rows) {
        if (!r.conversation_id) continue;
        map.set(String(r.conversation_id), {
          title: String(r.title || '').trim(),
          status: String(r.status || ''),
          stepCount: Number(r.step_count || 0),
        });
      }
    } catch {
      // Fall back to annotations/*.pbtxt if DB is momentarily locked
    } finally {
      try { db?.close(); } catch {}
    }
  }

  // 2. Overlay annotations/<id>.pbtxt titles (always fast & lock-free)
  const annDir = join(agRoot, 'annotations');
  if (existsSync(annDir)) {
    try {
      for (const f of readdirSync(annDir)) {
        if (!f.endsWith('.pbtxt')) continue;
        const id = f.slice(0, -6);
        try {
          const raw = readFileSync(join(annDir, f), 'utf8');
          const m = raw.match(/title\s*:\s*"((?:[^"\\]|\\.)*)"/);
          if (m && m[1]) {
            let title = m[1];
            try { title = JSON.parse(`"${m[1]}"`); } catch {}
            const prev = map.get(id) || {};
            if (title.trim()) map.set(id, { ...prev, title: title.trim() });
          }
        } catch {}
      }
    } catch {}
  }
  return map;
}

function findAgyCliPath() {
  const candidates = [];
  const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  candidates.push(join(localAppData, 'agy', 'bin', 'agy.exe'));
  candidates.push(join(homedir(), '.local', 'bin', 'agy'));
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return 'agy';
}

function parseAgyBucket(bucket) {
  if (!bucket || typeof bucket !== 'object') return null;
  const frac = Number(bucket.remaining_fraction);
  if (!Number.isFinite(frac)) return null;
  const remainingPercent = Math.max(0, Math.min(100, Math.round(frac * 100)));
  const usedPercent = Math.max(0, Math.min(100, 100 - remainingPercent));
  const resetAtMs = bucket.reset_time ? Date.parse(String(bucket.reset_time)) : 0;
  const resetAtEpoch = Number.isFinite(resetAtMs) && resetAtMs > 0 ? Math.floor(resetAtMs / 1000) : 0;
  return {
    id: String(bucket.id || ''),
    window: String(bucket.window || ''),
    remainingFraction: frac,
    remainingPercent,
    usedPercent,
    resetAtEpoch,
    resetTime: bucket.reset_time ? String(bucket.reset_time) : '',
  };
}

function hydrateQuotaWindow(raw, nowMs) {
  if (!raw) return null;
  return {
    usedPercent: raw.usedPercent,
    remainingPercent: raw.remainingPercent,
    resetAtEpoch: raw.resetAtEpoch,
    resetInText: raw.resetAtEpoch ? formatResetCountdown(raw.resetAtEpoch, nowMs) : '',
  };
}

function fetchAgyQuotaOnce() {
  return new Promise(resolve => {
    const bin = findAgyCliPath();
    execFile(
      bin,
      ['usage', '--json'],
      { timeout: 20000, windowsHide: true, maxBuffer: 512 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        try {
          const text = String(stdout).trim();
          const jsonStart = text.indexOf('{');
          if (jsonStart < 0) {
            resolve(null);
            return;
          }
          const parsed = JSON.parse(text.slice(jsonStart));
          const groups = parsed?.command?.data?.groups;
          if (!Array.isArray(groups) || groups.length === 0) {
            resolve(null);
            return;
          }

          let gemini5h = null;
          let geminiWeekly = null;
          let tp5h = null;
          let tpWeekly = null;

          for (const g of groups) {
            const gName = String(g?.name || '').toLowerCase();
            const buckets = Array.isArray(g?.buckets) ? g.buckets : [];
            for (const b of buckets) {
              const id = String(b?.id || '').toLowerCase();
              const win = String(b?.window || '').toLowerCase();
              const item = parseAgyBucket(b);
              if (!item) continue;

              if (id.includes('gemini') || gName.includes('gemini')) {
                if (win === '5h' || id.includes('5h')) gemini5h = item;
                else if (win === 'weekly' || id.includes('weekly')) geminiWeekly = item;
              } else if (id.includes('3p') || gName.includes('claude') || gName.includes('gpt')) {
                if (win === '5h' || id.includes('5h')) tp5h = item;
                else if (win === 'weekly' || id.includes('weekly')) tpWeekly = item;
              }
            }
          }

          if (!gemini5h && !geminiWeekly && !tp5h && !tpWeekly) {
            resolve(null);
            return;
          }

          resolve({
            updatedAtMs: Date.now(),
            primary: gemini5h,
            secondary: geminiWeekly,
            thirdParty5h: tp5h,
            thirdParty7d: tpWeekly,
          });
        } catch {
          resolve(null);
        }
      },
    );
  });
}

async function collectAntigravityStatus(nowMs = Date.now(), cachedQuota = null, quotaLoading = false) {
  const agRoot = join(homedir(), '.gemini', 'antigravity');
  const brainDir = join(agRoot, 'brain');
  const localMeta = loadAntigravityLocalMeta(agRoot);
  const todayStart = new Date(nowMs);
  todayStart.setHours(0, 0, 0, 0);
  const todayStartMs = todayStart.getTime();

  const apiList = await fetchAntigravityListFromApi();
  const conversations = [];
  let totalTodayTurns = 0;
  let totalTodayOutputTokens = 0;

  if (apiList && apiList.length > 0) {
    for (const c of apiList.slice(0, 10)) {
      const id = String(c.id || '');
      const meta = localMeta.get(id);
      const title = String(c.annotations?.title || meta?.title || c.state?.summary?.slice(0, 28) || id.slice(0, 8));
      const runState = String(c.state?.runState || 'RUN_STATE_IDLE');
      const running = runState === 'RUN_STATE_RUNNING';
      const transcript = id ? inspectTranscriptTail(brainDir, id, todayStartMs) : null;
      if (transcript) {
        totalTodayTurns += transcript.todayTurns;
        totalTodayOutputTokens += transcript.todayOutputTokens;
      }
      conversations.push({
        id,
        title,
        running,
        runState,
        model: transcript?.modelShort || 'Gemini',
        stepIndex: transcript?.stepIndex || meta?.stepCount || 0,
        lastTool: running ? (transcript?.lastTool || '思考中') : '空闲',
        contextTokens: transcript?.contextTokens || 0,
        updatedAtMs: c.state?.updateTime ? Date.parse(c.state.updateTime) : (transcript?.mtimeMs || 0),
      });
    }
  } else if (existsSync(brainDir)) {
    // Standalone mode: combine transcript.jsonl + conversation_summaries.db + annotations/*.pbtxt
    const dirs = [];
    try {
      for (const e of readdirSync(brainDir, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        const tpath = join(brainDir, e.name, '.system_generated', 'logs', 'transcript.jsonl');
        if (existsSync(tpath)) {
          try {
            dirs.push({ id: e.name, mtimeMs: statSync(tpath).mtimeMs });
          } catch {}
        }
      }
    } catch {}
    dirs.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const d of dirs.slice(0, 8)) {
      const tr = inspectTranscriptTail(brainDir, d.id, todayStartMs);
      if (!tr) continue;
      const meta = localMeta.get(d.id);
      totalTodayTurns += tr.todayTurns;
      totalTodayOutputTokens += tr.todayOutputTokens;
      const hasDbStatus = Boolean(meta?.status);
      const dbRunning = Boolean(meta?.status && meta.status.includes('RUNNING'));
      const recentlyActive = hasDbStatus
        ? (dbRunning || nowMs - tr.mtimeMs < 8_000)
        : (nowMs - tr.mtimeMs < 15_000 || (tr.lastStatus === 'RUNNING' && nowMs - tr.mtimeMs < 30_000));
      conversations.push({
        id: d.id,
        title: meta?.title || `会话 ${d.id.slice(0, 8)}`,
        running: recentlyActive,
        runState: recentlyActive ? 'RUN_STATE_RUNNING' : 'RUN_STATE_IDLE',
        model: tr.modelShort || 'Gemini',
        stepIndex: tr.stepIndex || meta?.stepCount || 0,
        lastTool: recentlyActive ? (tr.lastTool || '运行中') : '空闲',
        contextTokens: tr.contextTokens,
        updatedAtMs: tr.mtimeMs,
      });
    }
  }

  // Always prioritize currently running conversations, then most recently updated
  conversations.sort((a, b) => (Number(b.running) - Number(a.running)) || ((b.updatedAtMs || 0) - (a.updatedAtMs || 0)));

  const runningList = conversations.filter(c => c.running);
  const active = runningList[0] || conversations[0] || null;
  const primary = hydrateQuotaWindow(cachedQuota?.primary, nowMs);
  const secondary = hydrateQuotaWindow(cachedQuota?.secondary, nowMs);
  const tp5 = hydrateQuotaWindow(cachedQuota?.thirdParty5h, nowMs);
  const tp7 = hydrateQuotaWindow(cachedQuota?.thirdParty7d, nowMs);
  const quotaAvailable = Boolean(primary || secondary);
  let quotaNote = quotaLoading
    ? '正在通过官方 agy CLI 读取实时额度...'
    : '安装官方 agy CLI 并登录后可显示真实 5h / 周剩余额度';
  if (quotaAvailable) {
    const tpPart =
      tp5 && tp7
        ? ` · Claude/GPT 5h剩${tp5.remainingPercent}% 周剩${tp7.remainingPercent}%`
        : '';
    quotaNote = `官方 agy usage 实时同步${tpPart}`;
  }

  return {
    available: conversations.length > 0 || Boolean(apiList) || quotaAvailable,
    apiConnected: Boolean(apiList),
    quotaAvailable,
    quotaUpdatedAtMs: cachedQuota?.updatedAtMs || 0,
    primary,
    secondary,
    thirdParty: tp5 || tp7 ? { primary: tp5, secondary: tp7 } : null,
    running: runningList.length > 0,
    runningCount: runningList.length,
    todayTurns: totalTodayTurns,
    todayOutputTokens: totalTodayOutputTokens,
    quotaNote,
    activeConversation: active,
    conversations: conversations.slice(0, 6),
  };
}

export class UsageMonitor {
  constructor() {
    this.latest = null;
    this._agyQuotaCache = null;
    this._agyQuotaLastAttemptMs = 0;
    this._agyQuotaInflight = null;
  }

  _triggerAgyQuotaRefresh(force = false) {
    const now = Date.now();
    const minInterval = force ? 12_000 : 60_000;
    if (this._agyQuotaInflight) return this._agyQuotaInflight;
    if (this._agyQuotaLastAttemptMs > 0 && now - this._agyQuotaLastAttemptMs < minInterval) {
      return null;
    }
    this._agyQuotaLastAttemptMs = now;
    const p = fetchAgyQuotaOnce()
      .then(res => {
        if (res) this._agyQuotaCache = res;
        return this._agyQuotaCache;
      })
      .finally(() => {
        this._agyQuotaInflight = null;
      });
    this._agyQuotaInflight = p;
    return p;
  }

  async collect(forceQuota = false, waitQuotaMs = 0) {
    const nowMs = Date.now();
    const inflight = this._triggerAgyQuotaRefresh(forceQuota);
    if (waitQuotaMs > 0 && !this._agyQuotaCache && inflight) {
      await Promise.race([
        inflight,
        new Promise(r => setTimeout(r, waitQuotaMs)),
      ]);
    }

    const [codex, antigravity] = await Promise.all([
      Promise.resolve(collectCodexStatus(nowMs)),
      collectAntigravityStatus(nowMs, this._agyQuotaCache, Boolean(this._agyQuotaInflight)),
    ]);

    // Pre-format concise HUD strings so glasses rendering stays ultra-fast & zero-flicker
    const p5 = codex.primary;
    const p7 = codex.secondary;
    const codexStatusShort = !codex.available
      ? 'Codex 未检测到'
      : p5 && p7
        ? `Codex${codex.running ? '▶' : ''} 5h剩${p5.remainingPercent}% 周剩${p7.remainingPercent}%`
        : p5
          ? `Codex${codex.running ? '▶' : ''} 5h剩${p5.remainingPercent}%`
          : `Codex ${codex.running ? '运行中' : '空闲'}`;

    const ag5 = antigravity.primary;
    const ag7 = antigravity.secondary;
    const agStatusShort = !antigravity.available
      ? 'AGY 离线'
      : ag5 && ag7
        ? `AGY${antigravity.running ? '▶' : ''} 5h剩${ag5.remainingPercent}% 周剩${ag7.remainingPercent}%`
        : antigravity.running
          ? `AGY▶${antigravity.activeConversation?.lastTool || '运行中'}`
          : `AGY 空闲 · ${antigravity.todayTurns}轮`;

    const snapshot = {
      updatedAtMs: nowMs,
      clock: formatClockTime(nowMs),
      codex,
      antigravity,
      hud: {
        // Single-line compact strip shown at bottom of Lyrics HUD (includes BOTH 5h and weekly!)
        ticker: `${codexStatusShort} | ${agStatusShort}`,
        // Overview screen fields
        codexTitle: codex.activeSession
          ? `Codex [${codex.running ? codex.stage : '空闲'}] · ${codex.activeSession.title}`
          : 'Codex · 暂无会话',
        codexRemainPct: p5 ? p5.remainingPercent : 0,
        codexWeekRemainPct: p7 ? p7.remainingPercent : 0,
        codex5hLabel: p5 ? `5h 剩${p5.remainingPercent}% (${p5.resetInText})` : '5h 暂无',
        codex7dLabel: p7 ? `周 剩${p7.remainingPercent}% (${p7.resetInText})` : '周 暂无',
        codexRightBadge: codex.activeSession ? `CTX ${codex.activeSession.ctxPct}%` : (codex.planType || '—'),
        codexDetail: p5
          ? `5h 剩${p5.remainingPercent}% (${p5.resetInText}) · 周 剩${p7 ? p7.remainingPercent : '--'}% (${p7 ? p7.resetInText : '--'})`
          : '等待 Codex 产生会话记录以读取额度',
        agTitle: antigravity.activeConversation
          ? `AGY [${antigravity.running ? '运行中' : '空闲'}] · ${antigravity.activeConversation.title}`
          : 'Antigravity · 未检测到活跃对话',
        agRightBadge: antigravity.activeConversation?.model || 'AGY',
        agDetail: antigravity.activeConversation
          ? `第${antigravity.activeConversation.stepIndex}步 · ${antigravity.activeConversation.lastTool} · CTX ${formatTokens(antigravity.activeConversation.contextTokens)} · 今日${antigravity.todayTurns}轮`
          : '打开 Antigravity 开始任务后自动同步进度',
      },
    };
    this.latest = snapshot;
    return snapshot;
  }
}

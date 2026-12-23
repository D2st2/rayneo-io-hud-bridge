import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CACHE_VERSION = 3; // v3 adds aligned word-level karaoke timestamps `w: [[startMs, durMs, text], ...]`
const FALLBACK_TTL_MS = 60 * 60_000; // Non-QQ fallback expires after 1h so QQ Music recovers automatically

function decodeHtmlEntities(str) {
  return String(str ?? '')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)));
}

/**
 * Parse standard LRC text into sorted [{ timeMs, text, trans? }].
 */
export function parseLrc(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const text = decodeHtmlEntities(raw).replace(/\r\n?/g, '\n');
  let offsetMs = 0;
  const offsetMatch = text.match(/\[offset:\s*([+-]?\d+)\s*\]/i);
  if (offsetMatch) offsetMs = Number(offsetMatch[1]) || 0;

  const lines = [];
  const timeRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

  for (const row of text.split('\n')) {
    const timestamps = [];
    let match;
    timeRe.lastIndex = 0;
    while ((match = timeRe.exec(row)) !== null) {
      const min = Number(match[1]);
      const sec = Number(match[2]);
      let ms = 0;
      if (match[3]) {
        ms = match[3].length === 1 ? Number(match[3]) * 100
          : match[3].length === 2 ? Number(match[3]) * 10
          : Number(match[3]);
      }
      timestamps.push(Math.max(0, min * 60_000 + sec * 1000 + ms - offsetMs));
    }
    if (timestamps.length === 0) continue;
    const lyric = row.replace(timeRe, '').trim();
    if (!lyric) continue;
    for (const timeMs of timestamps) {
      lines.push({ timeMs, text: lyric });
    }
  }

  lines.sort((a, b) => a.timeMs - b.timeMs);

  const merged = [];
  for (const item of lines) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(prev.timeMs - item.timeMs) <= 20) {
      if (!prev.trans && item.text !== prev.text) {
        prev.trans = item.text;
      }
    } else {
      merged.push({ timeMs: item.timeMs, text: item.text });
    }
  }
  return merged;
}

/**
 * Parse NetEase YRC word-by-word format:
 * `[lineStart,lineDur](wordStart,wordDur,0)word...`
 * Returns [{ timeMs, durationMs, text, w: [[startMs, durMs, text], ...] }]
 */
export function parseYrc(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const text = decodeHtmlEntities(raw).replace(/\r\n?/g, '\n');
  const out = [];
  const lineRe = /^\[(\d+),(\d+)\](.*)$/;
  const wordRe = /\((\d+),(\d+),\d+\)([^(]*)/g;

  for (const rawRow of text.split('\n')) {
    const row = rawRow.trim();
    if (!row || row.startsWith('{')) continue; // Skip JSON metadata header lines in YRC
    const lm = lineRe.exec(row);
    if (!lm) continue;
    const lineStart = Number(lm[1]);
    const lineDur = Number(lm[2]);
    const body = lm[3] || '';

    const words = [];
    let full = '';
    wordRe.lastIndex = 0;
    let wm;
    while ((wm = wordRe.exec(body)) !== null) {
      const ws = Number(wm[1]);
      const wd = Number(wm[2]);
      const wt = wm[3] || '';
      if (!wt) continue;
      // Drop pure leading spaces before the very first audible token
      if (words.length === 0 && !wt.trim()) continue;
      words.push([ws, Math.max(1, wd), wt]);
      full += wt;
    }

    // Trim trailing pure-whitespace tokens
    while (words.length > 0 && !words[words.length - 1][2].trim()) {
      const popped = words.pop();
      full = full.slice(0, full.length - popped[2].length);
    }

    const trimmed = full.trim();
    if (!trimmed || words.length === 0) continue;
    // Use first word start as line anchor if lineStart is 0 while first word starts later
    const effectiveStart = lineStart > 0 ? lineStart : words[0][0];
    out.push({
      timeMs: effectiveStart,
      durationMs: lineDur,
      text: full,
      w: words,
    });
  }

  out.sort((a, b) => a.timeMs - b.timeMs);
  return out;
}

export function mergeTranslation(primaryLines, transLines) {
  if (!transLines || transLines.length === 0) return primaryLines;
  const result = primaryLines.map(item => ({ ...item }));
  for (const tr of transLines) {
    if (!tr.text || tr.text === '//') continue;
    let best = null;
    let bestDiff = 600;
    for (const item of result) {
      const diff = Math.abs(item.timeMs - tr.timeMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = item;
      }
    }
    if (best && !best.trans && tr.text !== best.text) {
      best.trans = tr.text;
    }
  }
  return result;
}

function normText(str) {
  return String(str ?? '')
    .toLowerCase()
    .replace(/[\s\u3000·•\-_'"`~!@#$%^&*+=|\\/:;,.<>?，。！？、；：“”‘’（）()\[\]【】《》]/g, '');
}

/**
 * Align NetEase YRC word-by-word cadence onto QQ Music's exact line timestamps!
 * Keeps QQ Music's zero-offset audio alignment while upgrading each line with true syllable timing.
 */
export function alignYrcWordsToLyrics(primaryLines, yrcLines) {
  if (!Array.isArray(primaryLines) || primaryLines.length === 0) return primaryLines;
  if (!Array.isArray(yrcLines) || yrcLines.length === 0) return primaryLines;

  const used = new Set();
  const yrcNorms = yrcLines.map(y => normText(y.text));
  let alignedCount = 0;

  const out = primaryLines.map((line, lineIdx) => {
    if (Array.isArray(line.w) && line.w.length > 0) return line;
    const targetNorm = normText(line.text);
    if (!targetNorm || targetNorm.length < 2) return line;

    // Search for the closest unused YRC line with matching text within +-6s
    let bestIdx = -1;
    let bestDiff = 6500;
    for (let i = 0; i < yrcLines.length; i++) {
      if (used.has(i)) continue;
      const yn = yrcNorms[i];
      if (!yn) continue;
      const textMatch =
        yn === targetNorm ||
        (yn.length >= 4 && targetNorm.length >= 4 && (yn.includes(targetNorm) || targetNorm.includes(yn)));
      if (!textMatch) continue;
      const diff = Math.abs(yrcLines[i].timeMs - line.timeMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }

    if (bestIdx < 0) return line;
    used.add(bestIdx);
    const y = yrcLines[bestIdx];
    const firstWordStart = y.w[0]?.[0] ?? y.timeMs;
    // Anchor first audible word to QQ Music's exact line.timeMs so NetEase intro shift cancels out completely
    const delta = line.timeMs - firstWordStart;
    const nextLineStart = lineIdx + 1 < primaryLines.length ? primaryLines[lineIdx + 1].timeMs : 0;

    const shiftedWords = y.w.map(([ws, wd, wt]) => {
      let ns = Math.max(0, Math.round(ws + delta));
      let nd = Math.max(20, Math.round(wd));
      if (nextLineStart > line.timeMs + 200 && ns + nd > nextLineStart + 150) {
        nd = Math.max(20, nextLineStart - ns);
      }
      return [ns, nd, wt];
    });

    alignedCount++;
    // Use the exact YRC concatenated text when attaching `w` so character/word spans match 100%
    return {
      ...line,
      text: y.text.trim() || line.text,
      w: shiftedWords,
    };
  });

  return { lines: out, alignedCount };
}

function stripParens(str) {
  return String(str ?? '')
    .replace(/\s*[\(（\[【][^\)）\]】]*[\)）\]】]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractVersionFlags(text) {
  const s = String(text ?? '');
  return {
    live: /\b(live|concert|unplugged|tour)\b|现场|巡演|演唱会|音乐节|好声音|好歌曲|我是歌手/i.test(s),
    remix: /\b(remix|mix|mashup|club|radio edit|sped up|slowed)\b|\b\d+(?:\.\d+)?x\b|dj|电音|慢摇|加快|加速|降调|改编/i.test(s),
    instrumental: /\b(instrumental|karaoke|piano|acoustic|orchestral)\b|伴奏|纯音乐|钢琴版|吉他版|清唱|和声/i.test(s),
    cover: /\bcover\b|翻唱/i.test(s),
  };
}

function splitArtistTokens(artist) {
  return String(artist ?? '')
    .split(/[\/,&、;；]+|\s+(?:feat\.?|ft\.?|and|x)\s+/i)
    .map(normText)
    .filter(t => t.length >= 1);
}

function scoreCandidate(cand, target) {
  let score = 0;

  // 1. Title match
  const tFull = normText(target.title);
  const tBase = normText(stripParens(target.title));
  const cFull = normText(cand.title);
  const cBase = normText(stripParens(cand.title));

  if (tFull && cFull === tFull) score += 70;
  else if (tBase && cBase === tBase) score += 55;
  else if (tBase && (cBase.includes(tBase) || tBase.includes(cBase))) score += 20;
  else score -= 50;

  // 2. Version / variant integrity (NEVER pick Remix/Live/Piano/DJ for a studio track!)
  const tFlags = extractVersionFlags(`${target.title} ${target.album || ''}`);
  const cFlags = extractVersionFlags(`${cand.title} ${cand.subtitle || ''} ${cand.album || ''}`);
  let unwantedVariant = false;
  for (const key of ['live', 'remix', 'instrumental', 'cover']) {
    if (!tFlags[key] && cFlags[key]) {
      score -= 160;
      unwantedVariant = true;
    } else if (tFlags[key] && cFlags[key]) {
      score += 55;
    } else if (tFlags[key] && !cFlags[key]) {
      score -= 55;
    }
  }

  // 3. Artist match
  const tArtists = splitArtistTokens(target.artist);
  const cArtists = splitArtistTokens(cand.artist);
  if (tArtists.length > 0 && cArtists.length > 0) {
    let matched = false;
    for (const ta of tArtists) {
      for (const ca of cArtists) {
        if (ta === ca || (ta.length >= 2 && (ca.includes(ta) || ta.includes(ca)))) {
          matched = true;
          break;
        }
      }
      if (matched) break;
    }
    score += matched ? 50 : -85;
  }

  // 4. Album match (skip bonus for unwanted remix/live albums)
  const tAlb = normText(stripParens(target.album || ''));
  const cAlb = normText(stripParens(cand.album || ''));
  if (!unwantedVariant && tAlb.length >= 2 && cAlb.length >= 2) {
    if (cAlb === tAlb) score += 55;
    else if (cAlb.includes(tAlb) || tAlb.includes(cAlb)) score += 35;
  }

  // 5. Duration match
  if (target.durationMs > 10_000 && cand.durationMs > 10_000) {
    const diffSec = Math.abs(cand.durationMs - target.durationMs) / 1000;
    if (diffSec <= 2) score += 55;
    else if (diffSec <= 5) score += 38;
    else if (diffSec <= 10) score += 15;
    else if (diffSec <= 20) score -= 15;
    else score -= 45;
  }

  return score;
}

async function fetchJson(url, options = {}, timeoutMs = 6000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    if (!res.ok) return null;
    return JSON.parse(await res.text());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchQQSmartboxCandidates(query) {
  const url = `https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?is_xml=0&key=${encodeURIComponent(query)}&format=json`;
  const j = await fetchJson(url, {
    headers: {
      Referer: 'https://y.qq.com/',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    },
  }, 6000);
  const items = j?.data?.song?.itemlist;
  if (!Array.isArray(items) || items.length === 0) return [];
  return items
    .filter(x => x && x.mid)
    .map(x => ({
      mid: x.mid,
      title: String(x.name || ''),
      name: String(x.name || ''),
      subtitle: '',
      singer: [{ name: String(x.singer || '') }],
      album: { name: '' },
      interval: 0,
    }));
}

async function searchQQMusicCandidates(query) {
  const body = JSON.stringify({
    comm: { ct: '19', cv: '1859', uin: '0' },
    req: {
      method: 'DoSearchForQQMusicDesktop',
      module: 'music.search.SearchCgiService',
      param: { grp: 1, num_per_page: 10, page_num: 1, query, search_type: 0 },
    },
  });
  const headers = {
    'Content-Type': 'application/json',
    Referer: 'https://y.qq.com/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    const searchJson = await fetchJson('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST',
      headers,
      body,
    }, 5500);
    const list = searchJson?.req?.data?.body?.song?.list;
    if (Array.isArray(list) && list.length > 0) return list;
    if (attempt === 0) await new Promise(r => setTimeout(r, 250));
  }

  return await searchQQSmartboxCandidates(query);
}

async function fetchQQLyricByMid(songmid) {
  const url = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(songmid)}&format=json&nobase64=0`;
  const headers = {
    Referer: 'https://y.qq.com/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    const lrcJson = await fetchJson(url, { headers }, 6500);
    if (lrcJson?.lyric) {
      const rawLrc = Buffer.from(lrcJson.lyric, 'base64').toString('utf8');
      const rawTrans = lrcJson.trans ? Buffer.from(lrcJson.trans, 'base64').toString('utf8') : '';
      const primary = parseLrc(rawLrc);
      if (primary.length > 0) {
        const trans = rawTrans ? parseLrc(rawTrans) : [];
        return mergeTranslation(primary, trans);
      }
    }
    if (attempt === 0) await new Promise(r => setTimeout(r, 250));
  }
  return null;
}

async function fetchQQDirectLyrics(target) {
  const exactQuery = [target.title, target.artist].filter(Boolean).join(' ').trim();
  const baseQuery = [stripParens(target.title), stripParens(target.artist)].filter(Boolean).join(' ').trim();
  if (!exactQuery && !baseQuery) return null;

  let list = await searchQQMusicCandidates(exactQuery || baseQuery);
  if (list.length === 0 && baseQuery && baseQuery !== exactQuery) {
    list = await searchQQMusicCandidates(baseQuery);
  }
  if (list.length === 0) return null;

  const scored = list
    .map(s => {
      const cand = {
        mid: s?.mid || s?.songmid || '',
        title: String(s?.title || s?.name || ''),
        subtitle: String(s?.subtitle || ''),
        artist: Array.isArray(s?.singer) ? s.singer.map(x => x?.name || '').filter(Boolean).join('/') : '',
        album: String(s?.album?.name || s?.album?.title || ''),
        durationMs: Number(s?.interval || 0) * 1000,
      };
      return { cand, score: scoreCandidate(cand, target) };
    })
    .filter(x => x.cand.mid)
    .sort((a, b) => b.score - a.score);

  for (const item of scored.slice(0, 2)) {
    if (item.score < -20) break;
    const lines = await fetchQQLyricByMid(item.cand.mid);
    if (lines && lines.length > 0) {
      return {
        source: 'qq-music',
        matchedTitle: item.cand.title,
        matchedDurationMs: item.cand.durationMs,
        lines,
      };
    }
  }
  return null;
}

async function fetchLrclibLyrics(target) {
  const cleanTitle = stripParens(target.title);
  const cleanArtist = stripParens(target.artist);
  const params = new URLSearchParams();
  if (cleanTitle) params.set('track_name', cleanTitle);
  if (cleanArtist) params.set('artist_name', cleanArtist);
  if (target.album) params.set('album_name', stripParens(target.album));
  if (target.durationMs > 0) params.set('duration', String(Math.round(target.durationMs / 1000)));

  const headers = { 'User-Agent': 'RayNeoLyricsHUD/0.5.0' };
  const exact = await fetchJson(`https://lrclib.net/api/get?${params.toString()}`, { headers }, 5500);
  if (exact?.syncedLyrics) {
    const exactCand = {
      title: String(exact.trackName || exact.name || ''),
      subtitle: '',
      artist: String(exact.artistName || ''),
      album: String(exact.albumName || ''),
      durationMs: Number(exact.duration || 0) * 1000,
    };
    if (scoreCandidate(exactCand, target) >= 10) {
      const lines = parseLrc(exact.syncedLyrics);
      if (lines.length > 0) {
        return { source: 'lrclib', matchedTitle: exactCand.title, matchedDurationMs: exactCand.durationMs, lines };
      }
    }
  }

  const searchParams = new URLSearchParams({ q: [target.title, cleanArtist].filter(Boolean).join(' ') });
  const results = await fetchJson(`https://lrclib.net/api/search?${searchParams.toString()}`, { headers }, 5500);
  if (Array.isArray(results)) {
    const scored = results
      .filter(r => r && typeof r.syncedLyrics === 'string' && r.syncedLyrics.trim())
      .map(r => {
        const cand = {
          title: String(r.trackName || r.name || ''),
          subtitle: '',
          artist: String(r.artistName || ''),
          album: String(r.albumName || ''),
          durationMs: Number(r.duration || 0) * 1000,
        };
        return { r, cand, score: scoreCandidate(cand, target) };
      })
      .sort((a, b) => b.score - a.score);

    const best = scored[0];
    if (best && best.score >= 0) {
      const lines = parseLrc(best.r.syncedLyrics);
      if (lines.length > 0) {
        return { source: 'lrclib', matchedTitle: best.cand.title, matchedDurationMs: best.cand.durationMs, lines };
      }
    }
  }
  return null;
}

/**
 * Fetch BOTH standard LRC + word-by-word YRC from NetEase using strict candidate scoring.
 */
async function fetchNeteaseBundle(target) {
  const q = encodeURIComponent([target.title, stripParens(target.artist)].filter(Boolean).join(' '));
  const headers = {
    Referer: 'https://music.163.com/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  };
  const search = await fetchJson(`https://music.163.com/api/search/get/web?s=${q}&type=1&limit=10`, { headers }, 5500);
  const songs = search?.result?.songs;
  if (!Array.isArray(songs) || songs.length === 0) return null;

  const scored = songs
    .map(s => {
      const cand = {
        id: s?.id,
        title: String(s?.name || ''),
        subtitle: Array.isArray(s?.alias) ? s.alias.join(' ') : '',
        artist: Array.isArray(s?.artists) ? s.artists.map(x => x?.name || '').filter(Boolean).join('/') : '',
        album: String(s?.album?.name || ''),
        durationMs: Number(s?.duration || 0),
      };
      return { cand, score: scoreCandidate(cand, target) };
    })
    .filter(x => x.cand.id)
    .sort((a, b) => b.score - a.score);

  for (const item of scored.slice(0, 2)) {
    if (item.score < -10) break;
    const lyricData = await fetchJson(
      `https://music.163.com/api/song/lyric?id=${item.cand.id}&lv=1&tv=1&yv=1`,
      { headers },
      5500,
    );
    const yrcLines = lyricData?.yrc?.lyric ? parseYrc(lyricData.yrc.lyric) : [];
    const lrcRaw = lyricData?.lrc?.lyric || '';
    const primary = lrcRaw ? parseLrc(lrcRaw) : [];
    const trans = lyricData?.tlyric?.lyric ? parseLrc(lyricData.tlyric.lyric) : [];

    if (yrcLines.length > 0 || primary.length > 0) {
      let mergedLines;
      if (yrcLines.length > 0) {
        mergedLines = mergeTranslation(
          yrcLines.map(y => ({ timeMs: y.timeMs, text: y.text.trim(), w: y.w })),
          trans,
        );
      } else {
        mergedLines = mergeTranslation(primary, trans);
      }
      return {
        source: yrcLines.length > 0 ? 'netease-yrc' : 'netease',
        matchedTitle: item.cand.title,
        matchedDurationMs: item.cand.durationMs,
        yrcLines,
        lines: mergedLines,
      };
    }
  }
  return null;
}

export class LyricsResolver {
  constructor(cacheDir, localMusicDir, qqClient = null) {
    this.cacheDir = cacheDir;
    this.localMusicDir = localMusicDir;
    this.qqClient = qqClient;
    this.memory = new Map();
    mkdirSync(cacheDir, { recursive: true });
  }

  #key(title, artist, album = '', durationMs = 0) {
    const durBucket = durationMs > 10_000 ? Math.round(durationMs / 10_000) : 0;
    return `v${CACHE_VERSION}::${normText(title)}::${normText(artist)}::${normText(stripParens(album))}::${durBucket}`;
  }

  #cachePath(key) {
    const hash = createHash('sha1').update(key).digest('hex');
    return join(this.cacheDir, `${hash}.json`);
  }

  findLocalLrc(title, artist) {
    if (!this.localMusicDir || !existsSync(this.localMusicDir)) return null;
    const candidates = [
      `${title} - ${artist}.lrc`,
      `${artist} - ${title}.lrc`,
      `${title}.lrc`,
    ].map(n => n.replace(/[<>:"/\\|?*]/g, '_'));
    for (const file of candidates) {
      const full = join(this.localMusicDir, file);
      if (existsSync(full)) {
        const lines = parseLrc(readFileSync(full, 'utf8'));
        if (lines.length > 0) return { source: 'local-lrc', lines };
      }
    }
    return null;
  }

  async resolve({ title, artist, album = '', durationMs = 0 }) {
    if (!title) return { source: 'none', lines: [] };
    const target = { title, artist, album, durationMs };
    const key = this.#key(title, artist, album, durationMs);
    const now = Date.now();

    const memHit = this.memory.get(key);
    if (memHit) {
      const isFallback = !String(memHit.source || '').startsWith('qq') && memHit.source !== 'local-lrc';
      if (!isFallback || (now - (memHit.cachedAt || 0) < FALLBACK_TTL_MS)) {
        return memHit;
      }
    }

    // 1. Local .lrc override
    const local = this.findLocalLrc(title, artist);
    if (local) {
      this.memory.set(key, { ...local, v: CACHE_VERSION, cachedAt: now });
      return local;
    }

    // 2. Disk cache (v3 schema with word-level `w` timestamps)
    const cp = this.#cachePath(key);
    if (existsSync(cp)) {
      try {
        const cached = JSON.parse(readFileSync(cp, 'utf8'));
        const isV3 = cached.v === CACHE_VERSION;
        const isFallback = !String(cached.source || '').startsWith('qq') && cached.source !== 'local-lrc';
        const fresh = !isFallback || (now - Number(cached.cachedAt || 0) < FALLBACK_TTL_MS);
        if (isV3 && fresh && Array.isArray(cached.lines) && cached.lines.length > 0) {
          this.memory.set(key, cached);
          return cached;
        }
      } catch {}
    }

    // 3. Parallel fetch: QQ Music exact line timeline + NetEase YRC word-level cadence!
    const [qqRes, neRes] = await Promise.all([
      fetchQQDirectLyrics(target),
      fetchNeteaseBundle(target),
    ]);

    let result = null;
    if (qqRes) {
      if (neRes?.yrcLines?.length > 0) {
        const aligned = alignYrcWordsToLyrics(qqRes.lines, neRes.yrcLines);
        result = {
          ...qqRes,
          source: aligned.alignedCount >= 3 ? 'qq+yrc' : 'qq-music',
          wordLinesCount: aligned.alignedCount,
          lines: aligned.lines,
        };
      } else {
        result = qqRes;
      }
    } else {
      const lrcRes = await fetchLrclibLyrics(target);
      if (lrcRes) {
        if (neRes?.yrcLines?.length > 0) {
          const aligned = alignYrcWordsToLyrics(lrcRes.lines, neRes.yrcLines);
          result = {
            ...lrcRes,
            source: aligned.alignedCount >= 3 ? 'lrclib+yrc' : 'lrclib',
            wordLinesCount: aligned.alignedCount,
            lines: aligned.lines,
          };
        } else {
          result = lrcRes;
        }
      } else if (neRes) {
        result = {
          source: neRes.source,
          matchedTitle: neRes.matchedTitle,
          matchedDurationMs: neRes.matchedDurationMs,
          wordLinesCount: neRes.yrcLines?.length || 0,
          lines: neRes.lines,
        };
      }
    }

    const finalResult = result
      ? { ...result, v: CACHE_VERSION, cachedAt: now }
      : { source: 'none', lines: [], v: CACHE_VERSION, cachedAt: now };

    if (finalResult.lines.length > 0) {
      this.memory.set(key, finalResult);
      try {
        writeFileSync(cp, JSON.stringify(finalResult), 'utf8');
      } catch {}
    }
    return finalResult;
  }
}

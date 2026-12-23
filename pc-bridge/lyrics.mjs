import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CACHE_VERSION = 2;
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

  // 1. Title match (compare both full & base title without parenthetical suffixes)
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

  // 4. Album match (SMTC provides exact album name from QQ Music; skip bonus for unwanted remix/live albums!)
  const tAlb = normText(stripParens(target.album || ''));
  const cAlb = normText(stripParens(cand.album || ''));
  if (!unwantedVariant && tAlb.length >= 2 && cAlb.length >= 2) {
    if (cAlb === tAlb) score += 55;
    else if (cAlb.includes(tAlb) || tAlb.includes(cAlb)) score += 35;
  }

  // 5. Duration match (decisive between clean studio cuts, never overrides unwanted Remix/Live penalty)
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

  // Primary: QQ Music Desktop search (has full album & duration metadata)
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

  // Secondary QQ-native channel: smartbox_new.fcg (stays on exact QQ Music lyric timing even if musicu.fcg rate-limits!)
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

  // Try top 2 positively-scored candidates (skip obviously wrong covers/remixes)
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

  const headers = { 'User-Agent': 'RayNeoLyricsHUD/0.4.3' };
  const exact = await fetchJson(`https://lrclib.net/api/get?${params.toString()}`, { headers }, 6000);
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
  const results = await fetchJson(`https://lrclib.net/api/search?${searchParams.toString()}`, { headers }, 6000);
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

async function fetchNeteaseLyrics(target) {
  const q = encodeURIComponent([target.title, stripParens(target.artist)].filter(Boolean).join(' '));
  const headers = {
    Referer: 'https://music.163.com/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  };
  const search = await fetchJson(`https://music.163.com/api/search/get/web?s=${q}&type=1&limit=10`, { headers }, 6000);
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
    const lyricData = await fetchJson(`https://music.163.com/api/song/lyric?id=${item.cand.id}&lv=1&tv=1`, { headers }, 6000);
    const lrc = lyricData?.lrc?.lyric;
    if (!lrc) continue;
    const primary = parseLrc(lrc);
    if (primary.length === 0) continue;
    const trans = lyricData?.tlyric?.lyric ? parseLrc(lyricData.tlyric.lyric) : [];
    return {
      source: 'netease',
      matchedTitle: item.cand.title,
      matchedDurationMs: item.cand.durationMs,
      lines: mergeTranslation(primary, trans),
    };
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
      const isFallback = memHit.source !== 'qq-music' && memHit.source !== 'local-lrc';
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

    // 2. Disk cache (strictly v2 schema; non-QQ fallbacks expire after 1h so QQ Music recovers automatically)
    const cp = this.#cachePath(key);
    if (existsSync(cp)) {
      try {
        const cached = JSON.parse(readFileSync(cp, 'utf8'));
        const isV2 = cached.v === CACHE_VERSION;
        const isFallback = cached.source !== 'qq-music' && cached.source !== 'local-lrc';
        const fresh = !isFallback || (now - Number(cached.cachedAt || 0) < FALLBACK_TTL_MS);
        if (isV2 && fresh && Array.isArray(cached.lines) && cached.lines.length > 0) {
          this.memory.set(key, cached);
          return cached;
        }
      } catch {}
    }

    // 3. Multi-source scored lookup: QQ Music (with retry) -> LRCLIB -> NetEase
    let result = await fetchQQDirectLyrics(target);
    if (!result) result = await fetchLrclibLyrics(target);
    if (!result) result = await fetchNeteaseLyrics(target);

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

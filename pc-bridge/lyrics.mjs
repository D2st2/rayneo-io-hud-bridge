import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Parse standard LRC text into sorted [{ timeMs, text, trans? }].
 */
export function parseLrc(raw) {
  if (!raw || typeof raw !== 'string') return [];
  const text = raw.replace(/\r\n?/g, '\n');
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

function cleanQuery(str) {
  return String(str ?? '')
    .replace(/\s*[\(（\[【][^\)）\]】]*(?:live|remix|feat\.?|ft\.?|伴奏|纯音乐|翻唱|现场|版|ver\.?)[^\)）\]】]*[\)）\]】]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchJson(url, headers = {}, timeoutMs = 6000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    if (!res.ok) return null;
    return JSON.parse(await res.text());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLrclibLyrics(title, artist, album, durationMs) {
  const cleanTitle = cleanQuery(title);
  const cleanArtist = cleanQuery(artist);
  const params = new URLSearchParams();
  if (cleanTitle) params.set('track_name', cleanTitle);
  if (cleanArtist) params.set('artist_name', cleanArtist);
  if (album) params.set('album_name', album);
  if (durationMs > 0) params.set('duration', String(Math.round(durationMs / 1000)));

  const exact = await fetchJson(`https://lrclib.net/api/get?${params.toString()}`, {
    'User-Agent': 'RayNeoLyricsHUD/0.1.0',
  });
  if (exact?.syncedLyrics) {
    const lines = parseLrc(exact.syncedLyrics);
    if (lines.length > 0) return { source: 'lrclib', lines };
  }

  const searchParams = new URLSearchParams({ q: [cleanTitle, cleanArtist].filter(Boolean).join(' ') });
  const results = await fetchJson(`https://lrclib.net/api/search?${searchParams.toString()}`, {
    'User-Agent': 'RayNeoLyricsHUD/0.1.0',
  });
  if (Array.isArray(results)) {
    const withSynced = results.filter(r => r && typeof r.syncedLyrics === 'string' && r.syncedLyrics.trim());
    if (withSynced.length > 0) {
      withSynced.sort((a, b) => {
        if (!durationMs) return 0;
        return Math.abs((a.duration ?? 0) * 1000 - durationMs) - Math.abs((b.duration ?? 0) * 1000 - durationMs);
      });
      const lines = parseLrc(withSynced[0].syncedLyrics);
      if (lines.length > 0) return { source: 'lrclib', lines };
    }
  }
  return null;
}

async function fetchQQDirectLyrics(title, artist, durationMs) {
  const query = [cleanQuery(title), cleanQuery(artist)].filter(Boolean).join(' ').trim();
  if (!query) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const searchRes = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Referer: 'https://y.qq.com/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
      body: JSON.stringify({
        comm: { ct: '19', cv: '1859', uin: '0' },
        req: {
          method: 'DoSearchForQQMusicDesktop',
          module: 'music.search.SearchCgiService',
          param: { grp: 1, num_per_page: 5, page_num: 1, query, search_type: 0 },
        },
      }),
      signal: ctrl.signal,
    });
    if (!searchRes.ok) return null;
    const searchJson = await searchRes.json();
    const list = searchJson?.req?.data?.body?.song?.list || [];
    if (!Array.isArray(list) || list.length === 0) return null;

    // Pick closest duration match if available
    let picked = list[0];
    if (durationMs > 0) {
      let bestDiff = Infinity;
      for (const s of list) {
        const sDur = Number(s.interval || 0) * 1000;
        const diff = sDur > 0 ? Math.abs(sDur - durationMs) : 999999;
        if (diff < bestDiff) {
          bestDiff = diff;
          picked = s;
        }
      }
    }
    const songmid = picked?.mid || picked?.songmid;
    if (!songmid) return null;

    const lrcRes = await fetch(
      `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(songmid)}&format=json&nobase64=0`,
      {
        headers: {
          Referer: 'https://y.qq.com/',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        signal: ctrl.signal,
      },
    );
    if (!lrcRes.ok) return null;
    const lrcJson = await lrcRes.json();
    const rawLrc = lrcJson?.lyric ? Buffer.from(lrcJson.lyric, 'base64').toString('utf8') : '';
    const rawTrans = lrcJson?.trans ? Buffer.from(lrcJson.trans, 'base64').toString('utf8') : '';
    const primary = parseLrc(rawLrc);
    if (primary.length === 0) return null;
    const trans = rawTrans ? parseLrc(rawTrans) : [];
    return { source: 'qq-music', lines: mergeTranslation(primary, trans) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchNeteaseLyrics(title, artist) {
  const q = encodeURIComponent([cleanQuery(title), cleanQuery(artist)].filter(Boolean).join(' '));
  const search = await fetchJson(`https://music.163.com/api/search/get/web?s=${q}&type=1&limit=5`, {
    Referer: 'https://music.163.com/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  });
  const id = search?.result?.songs?.[0]?.id;
  if (!id) return null;
  const lyricData = await fetchJson(`https://music.163.com/api/song/lyric?id=${id}&lv=1&tv=1`, {
    Referer: 'https://music.163.com/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  });
  const lrc = lyricData?.lrc?.lyric;
  if (!lrc) return null;
  const primary = parseLrc(lrc);
  if (primary.length === 0) return null;
  const trans = lyricData?.tlyric?.lyric ? parseLrc(lyricData.tlyric.lyric) : [];
  return { source: 'netease', lines: mergeTranslation(primary, trans) };
}

export class LyricsResolver {
  constructor(cacheDir, localMusicDir, qqClient = null) {
    this.cacheDir = cacheDir;
    this.localMusicDir = localMusicDir;
    this.qqClient = qqClient;
    this.memory = new Map();
    mkdirSync(cacheDir, { recursive: true });
  }

  #key(title, artist) {
    return `${String(title).trim().toLowerCase()}::${String(artist).trim().toLowerCase()}`;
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
    const key = this.#key(title, artist);
    if (this.memory.has(key)) return this.memory.get(key);

    // 1. Local .lrc override
    const local = this.findLocalLrc(title, artist);
    if (local) {
      this.memory.set(key, local);
      return local;
    }

    // 2. Disk cache
    const cp = this.#cachePath(key);
    if (existsSync(cp)) {
      try {
        const cached = JSON.parse(readFileSync(cp, 'utf8'));
        if (Array.isArray(cached.lines) && cached.lines.length > 0) {
          this.memory.set(key, cached);
          return cached;
        }
      } catch {}
    }

    // 3. Multi-source online lookup: QQ Music Desktop API -> LRCLIB -> NetEase
    let result = await fetchQQDirectLyrics(title, artist, durationMs);
    if (!result) result = await fetchLrclibLyrics(title, artist, album, durationMs);
    if (!result) result = await fetchNeteaseLyrics(title, artist);

    const finalResult = result ?? { source: 'none', lines: [] };
    this.memory.set(key, finalResult);
    if (finalResult.lines.length > 0) {
      try {
        writeFileSync(cp, JSON.stringify(finalResult), 'utf8');
      } catch {}
    }
    return finalResult;
  }
}

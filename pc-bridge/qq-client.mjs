import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  search as qqSearch,
  getLyric as qqGetLyric,
  getMusicPlay as qqGetMusicPlay,
  getQQLoginQr,
  checkQQLoginQr,
  getWXLoginQr,
  checkWXLoginQr,
} from '@sansenjian/qq-music-api/sdk';
import { getUserPlaylists, songListDetail } from '@sansenjian/qq-music-api/services';
import { parseLrc, mergeTranslation } from './lyrics.mjs';

function decodeHtmlEntities(str) {
  return String(str ?? '')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function normalizeUin(raw) {
  const s = String(raw ?? '').trim();
  const digits = s.replace(/^o0*/i, '').replace(/\D+/g, '');
  return digits;
}

function extractSingerNames(singer) {
  if (typeof singer === 'string') return singer;
  if (Array.isArray(singer)) {
    return singer.map(s => s?.name || s?.title || '').filter(Boolean).join(' / ');
  }
  return '';
}

export class QQMusicClient {
  constructor(sessionFile) {
    this.sessionFile = sessionFile;
    this.session = { uin: '', cookie: '', updatedAt: 0 };
    this.#load();
  }

  #load() {
    try {
      if (existsSync(this.sessionFile)) {
        const parsed = JSON.parse(readFileSync(this.sessionFile, 'utf8'));
        if (parsed && typeof parsed.cookie === 'string') {
          this.session = {
            uin: normalizeUin(parsed.uin),
            cookie: parsed.cookie.trim(),
            updatedAt: parsed.updatedAt || Date.now(),
          };
        }
      }
    } catch {
      // Ignore corrupt session file
    }
  }

  #save() {
    try {
      mkdirSync(dirname(this.sessionFile), { recursive: true });
      writeFileSync(this.sessionFile, JSON.stringify(this.session, null, 2), 'utf8');
    } catch {
      // Non-fatal
    }
  }

  getStatus() {
    return {
      loggedIn: Boolean(this.session.cookie && this.session.uin),
      uin: this.session.uin,
      updatedAt: this.session.updatedAt,
    };
  }

  setSession({ uin, cookie }) {
    let resolvedUin = normalizeUin(uin);
    if (!resolvedUin && cookie) {
      const m = cookie.match(/(?:^|;\s*)(?:uin|p_uin|wxuin)=o?0*(\d+)/i);
      if (m) resolvedUin = m[1];
    }
    this.session = {
      uin: resolvedUin,
      cookie: String(cookie ?? '').trim(),
      updatedAt: Date.now(),
    };
    this.#save();
    return this.getStatus();
  }

  clearSession() {
    this.session = { uin: '', cookie: '', updatedAt: 0 };
    this.#save();
    return this.getStatus();
  }

  async createQQQr() {
    const res = await getQQLoginQr();
    return res?.body ?? res;
  }

  async pollQQQr({ ptqrtoken, qrsig }) {
    const res = await checkQQLoginQr({ ptqrtoken, qrsig });
    const body = res?.body ?? res;
    if (body?.isOk && body?.session?.cookie) {
      this.setSession({ uin: body.session.uin || body.session.loginUin, cookie: body.session.cookie });
    }
    return body;
  }

  async createWXQr() {
    const res = await getWXLoginQr();
    return res?.body ?? res;
  }

  async pollWXQr({ uuid }) {
    const res = await checkWXLoginQr({ uuid });
    const body = res?.body ?? res;
    if (body?.isOk && body?.session?.cookie) {
      this.setSession({ uin: body.session.uin || body.session.loginUin, cookie: body.session.cookie });
    }
    return body;
  }

  async searchSongs(key, limit = 6) {
    const res = await qqSearch({ key, limit, page: 1 });
    const body = res?.body ?? {};
    const list =
      body?.response?.data?.song?.list ??
      body?.data?.song?.list ??
      body?.response?.req_0?.data?.body?.song?.list ??
      [];
    if (!Array.isArray(list)) return [];
    return list.map(item => ({
      songmid: item.songmid || item.mid || '',
      songid: item.songid || item.id || 0,
      title: item.songname || item.name || item.title || '',
      artist: extractSingerNames(item.singer),
      album: item.albumname || item.album?.name || '',
      durationMs: (item.interval || 0) * 1000,
      mediaMid: item.strMediaMid || item.file?.media_mid || item.songmid || item.mid || '',
    })).filter(s => s.songmid);
  }

  async fetchLyricsByMid(songmid) {
    if (!songmid) return null;
    const res = await qqGetLyric({
      songmid,
      isFormat: false,
      cookie: this.session.cookie || undefined,
    });
    const body = res?.body ?? {};
    const rawPrimary =
      body?.response?.lyric ??
      body?.data?.lyric ??
      body?.lyric ??
      '';
    const rawTrans =
      body?.response?.trans ??
      body?.data?.trans ??
      body?.trans ??
      '';
    if (!rawPrimary) return null;
    const primary = parseLrc(decodeHtmlEntities(rawPrimary));
    if (primary.length === 0) return null;
    const trans = rawTrans ? parseLrc(decodeHtmlEntities(rawTrans)) : [];
    return {
      source: 'qq-sdk',
      songmid,
      lines: mergeTranslation(primary, trans),
    };
  }

  async fetchLyricsByQuery(title, artist, durationMs = 0) {
    const q = [title, artist].filter(Boolean).join(' ').trim();
    if (!q) return null;
    const songs = await this.searchSongs(q, 5);
    if (songs.length === 0) return null;
    let chosen = songs[0];
    if (durationMs > 0) {
      let bestDiff = Infinity;
      for (const s of songs) {
        if (!s.durationMs) continue;
        const d = Math.abs(s.durationMs - durationMs);
        if (d < bestDiff) {
          bestDiff = d;
          chosen = s;
        }
      }
    }
    return this.fetchLyricsByMid(chosen.songmid);
  }

  async getPlaylists() {
    if (!this.session.uin) return [];
    const res = await getUserPlaylists({
      uin: this.session.uin,
      offset: 0,
      limit: 40,
      cookie: this.session.cookie,
    });
    const raw =
      res?.body?.response?.data?.playlists ??
      res?.body?.data?.playlists ??
      [];
    if (!Array.isArray(raw)) return [];
    return raw.map(p => ({
      disstid: String(p.dissid ?? p.tid ?? p.id ?? ''),
      name: String(p.dissname ?? p.diss_name ?? p.name ?? p.title ?? '未命名歌单'),
      songCount: Number(p.song_cnt ?? p.songnum ?? p.song_count ?? 0),
    })).filter(p => p.disstid && p.disstid !== '0');
  }

  async getPlaylistTracks(disstid) {
    if (!disstid) return { name: '', tracks: [] };
    const res = await songListDetail({
      method: 'get',
      params: { disstid: String(disstid) },
      option: this.session.cookie ? { headers: { Cookie: this.session.cookie } } : {},
    });
    const body = res?.body ?? {};
    const cd = body?.response?.cdlist?.[0] ?? body?.data?.cdlist?.[0] ?? body?.data ?? {};
    const name = String(cd.dissname ?? cd.name ?? '');
    const songlist = Array.isArray(cd.songlist) ? cd.songlist : [];
    const tracks = songlist.slice(0, 80).map(item => ({
      songmid: item.mid || item.songmid || '',
      songid: item.id || item.songid || 0,
      mediaMid: item.file?.media_mid || item.strMediaMid || item.mid || item.songmid || '',
      title: String(item.name || item.title || item.songname || ''),
      artist: extractSingerNames(item.singer),
      durationMs: Number(item.interval || 0) * 1000,
    })).filter(t => t.songmid);
    return { name, tracks };
  }

  async getPlayableUrl(songmid, mediaId = '') {
    // Prefer MP3 128k (broadest playback compatibility across iOS/Android rApp audioPlayback) -> fallback m4a
    for (const quality of ['128', 'm4a', '320']) {
      try {
        const res = await qqGetMusicPlay({
          songmid,
          quality,
          mediaId: mediaId || undefined,
          cookie: this.session.cookie || undefined,
        });
        const entry = res?.body?.data?.playUrl?.[songmid] ?? res?.body?.data;
        const url = entry?.url;
        if (url && typeof url === 'string' && url.startsWith('http')) {
          return {
            url,
            ext: quality === 'm4a' ? 'm4a' : 'mp3',
            quality,
          };
        }
      } catch {
        // Try next quality
      }
    }
    return null;
  }

  async downloadTrackForPhone({ songmid, mediaMid = '', title = '', artist = '', durationMs = 0 }) {
    const play = await this.getPlayableUrl(songmid, mediaMid);
    if (!play) {
      throw new Error('无法获取该歌曲播放链接（可能需要先扫码登录 QQ 音乐或该曲为 VIP 专属）');
    }
    const audioRes = await fetch(play.url, {
      headers: {
        Referer: 'https://y.qq.com/',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
    });
    if (!audioRes.ok) {
      throw new Error(`下载音频流失败: HTTP ${audioRes.status}`);
    }
    const arrayBuf = await audioRes.arrayBuffer();
    const bytes = Buffer.from(arrayBuf);
    const lrc = await this.fetchLyricsByMid(songmid);
    return {
      meta: {
        id: songmid,
        songmid,
        ext: play.ext,
        title: title || songmid,
        artist,
        durationMs,
        sizeBytes: bytes.length,
      },
      bytes,
      lines: lrc?.lines ?? [],
    };
  }
}

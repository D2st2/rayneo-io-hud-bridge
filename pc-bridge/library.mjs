import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { parseLrc } from './lyrics.mjs';

const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.wav', '.aac', '.ogg']);

function parseFileNameMeta(stem) {
  const parts = stem.split(/\s+-\s+/);
  if (parts.length >= 2) {
    return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() };
  }
  return { title: stem.trim(), artist: '' };
}

export class LocalLibrary {
  constructor(musicDir, lyricsResolver) {
    this.musicDir = musicDir;
    this.lyricsResolver = lyricsResolver;
    mkdirSync(musicDir, { recursive: true });
  }

  scan() {
    if (!existsSync(this.musicDir)) return [];
    const entries = readdirSync(this.musicDir, { withFileTypes: true });
    const tracks = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = extname(entry.name).toLowerCase();
      if (!AUDIO_EXTS.has(ext)) continue;
      const fullPath = join(this.musicDir, entry.name);
      const st = statSync(fullPath);
      const stem = basename(entry.name, ext);
      const meta = parseFileNameMeta(stem);
      const id = createHash('sha1').update(entry.name).digest('hex').slice(0, 12);
      const lrcPath = join(this.musicDir, `${stem}.lrc`);
      tracks.push({
        id,
        fileName: entry.name,
        ext: ext.slice(1),
        title: meta.title,
        artist: meta.artist,
        sizeBytes: st.size,
        hasLocalLrc: existsSync(lrcPath),
        fullPath,
        lrcPath: existsSync(lrcPath) ? lrcPath : null,
      });
    }
    tracks.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
    return tracks;
  }

  listPublic() {
    return this.scan().map(({ id, fileName, ext, title, artist, sizeBytes, hasLocalLrc }) => ({
      id,
      fileName,
      ext,
      title,
      artist,
      sizeBytes,
      hasLocalLrc,
    }));
  }

  async loadTrackBundle(id) {
    const track = this.scan().find(t => t.id === id);
    if (!track) return null;
    const bytes = readFileSync(track.fullPath);
    let lines = [];
    if (track.lrcPath) {
      lines = parseLrc(readFileSync(track.lrcPath, 'utf8'));
    } else if (this.lyricsResolver) {
      const resolved = await this.lyricsResolver.resolve({ title: track.title, artist: track.artist });
      lines = resolved.lines;
    }
    return {
      meta: {
        id: track.id,
        fileName: track.fileName,
        ext: track.ext,
        title: track.title,
        artist: track.artist,
        sizeBytes: track.sizeBytes,
      },
      bytes,
      lines,
    };
  }
}

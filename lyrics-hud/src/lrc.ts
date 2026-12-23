import type { LyricLine } from './types'

export function formatTimeMs(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function decodeHtmlEntities(str: string): string {
  return String(str ?? '')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
}

export function parseLrc(raw: string): LyricLine[] {
  if (!raw || typeof raw !== 'string') return []
  const text = raw.replace(/\r\n?/g, '\n')
  let offsetMs = 0
  const offsetMatch = text.match(/\[offset:\s*([+-]?\d+)\s*\]/i)
  if (offsetMatch) offsetMs = Number(offsetMatch[1]) || 0

  const rows: LyricLine[] = []
  const timeRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g

  for (const line of text.split('\n')) {
    const stamps: number[] = []
    timeRe.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = timeRe.exec(line)) !== null) {
      const min = Number(match[1])
      const sec = Number(match[2])
      let ms = 0
      if (match[3]) {
        ms = match[3].length === 1 ? Number(match[3]) * 100
          : match[3].length === 2 ? Number(match[3]) * 10
          : Number(match[3])
      }
      stamps.push(Math.max(0, min * 60_000 + sec * 1000 + ms - offsetMs))
    }
    if (stamps.length === 0) continue
    const content = line.replace(timeRe, '').trim()
    if (!content) continue
    for (const timeMs of stamps) {
      rows.push({ timeMs, text: content })
    }
  }

  rows.sort((a, b) => a.timeMs - b.timeMs)

  const merged: LyricLine[] = []
  for (const item of rows) {
    const prev = merged[merged.length - 1]
    if (prev && Math.abs(prev.timeMs - item.timeMs) <= 20) {
      if (!prev.trans && item.text !== prev.text) {
        prev.trans = item.text
      }
    } else {
      merged.push({ timeMs: item.timeMs, text: item.text })
    }
  }
  return merged
}

export function mergeTranslation(primary: LyricLine[], trans: LyricLine[]): LyricLine[] {
  if (!trans || trans.length === 0) return primary
  const out = primary.map(item => ({ ...item }))
  for (const tr of trans) {
    if (!tr.text || tr.text === '//') continue
    let best: LyricLine | null = null
    let bestDiff = 600
    for (const item of out) {
      const d = Math.abs(item.timeMs - tr.timeMs)
      if (d < bestDiff) {
        bestDiff = d
        best = item
      }
    }
    if (best && !best.trans && tr.text !== best.text) {
      best.trans = tr.text
    }
  }
  return out
}

export function findActiveLyricIndex(lines: readonly LyricLine[], positionMs: number): number {
  if (lines.length === 0) return -1
  let lo = 0
  let hi = lines.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].timeMs <= positionMs + 120) {
      ans = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return ans
}

export interface KaraokeSlice {
  sung: string
  rest: string
  sungCount: number
  progress: number // 0.0 .. 1.0
  vocalEnergy: number // 0.2 .. 1.0 (peaks at syllable attacks)
}

function charSpeechWeight(ch: string): number {
  const code = ch.charCodeAt(0)
  if (ch === ' ' || ch === '\t') return 0.3
  if (/[,.;:!?'"""''()（）\-—~·、，。！？]/.test(ch)) return 0.35
  return code > 127 ? 1.85 : 0.9
}

export function measureVisualUnits(text: string): number {
  let u = 0
  for (const ch of text) {
    u += ch.charCodeAt(0) > 127 ? 2 : 1
  }
  return u
}

/**
 * Compute karaoke sweep split (sung prefix + unsung suffix) and live vocal energy.
 * Uses exact YRC word timestamps `line.w` when present, and falls back to speech-weighted interpolation.
 */
export function computeKaraokeSlice(
  line: LyricLine | null,
  nextLine: LyricLine | null,
  positionMs: number,
): KaraokeSlice {
  if (!line || !line.text) {
    return { sung: '', rest: '', sungCount: 0, progress: 0, vocalEnergy: 0.25 }
  }

  const text = line.text
  const words = line.w

  // Path 1: Real word-level timestamps [[startMs, durMs, wordText], ...]
  if (Array.isArray(words) && words.length > 0) {
    let full = ''
    let sung = ''
    let sungLen = 0
    let totalLen = 0
    let activeEnergy = 0.32

    for (let i = 0; i < words.length; i++) {
      const [ws, wd, wt] = words[i]
      const token = String(wt || '')
      if (!token) continue
      const chars = Array.from(token)
      totalLen += chars.length
      full += token

      const dur = Math.max(40, Number(wd || 0))
      if (positionMs >= ws + dur) {
        sung += token
        sungLen += chars.length
      } else if (positionMs > ws) {
        const frac = Math.max(0, Math.min(1, (positionMs - ws) / dur))
        // Highlight current word smoothly letter-by-letter (always at least 1 char once onset passes)
        const take = Math.max(1, Math.min(chars.length, Math.ceil(chars.length * frac)))
        sung += chars.slice(0, take).join('')
        sungLen += take
        // Energy peaks sharply right on syllable attack, decays gently during sustained hold
        activeEnergy = 0.52 + 0.48 * Math.exp(-frac * 2.2)
      }
    }

    const fullChars = Array.from(full)
    const clamped = Math.max(0, Math.min(fullChars.length, sungLen))
    const rest = fullChars.slice(clamped).join('')
    const progress = totalLen > 0 ? clamped / totalLen : 0
    return {
      sung,
      rest,
      sungCount: clamped,
      progress,
      vocalEnergy: clamped >= totalLen ? 0.3 : activeEnergy,
    }
  }

  // Path 2: Speech-weighted smooth fallback for line-only LRC
  const chars = Array.from(text)
  const start = line.timeMs
  const rawSpan = nextLine && nextLine.timeMs > start + 250
    ? Math.min(9000, nextLine.timeMs - start)
    : 4200
  const singDur = Math.max(600, rawSpan * 0.88)
  const elapsed = positionMs - start

  if (elapsed <= 0) {
    return { sung: '', rest: text, sungCount: 0, progress: 0, vocalEnergy: 0.3 }
  }
  if (elapsed >= singDur) {
    return { sung: text, rest: '', sungCount: chars.length, progress: 1, vocalEnergy: 0.3 }
  }

  let totalW = 0
  const weights: number[] = []
  for (const ch of chars) {
    const w = charSpeechWeight(ch)
    weights.push(w)
    totalW += w
  }

  const targetW = (elapsed / singDur) * totalW
  let acc = 0
  let count = 0
  for (let i = 0; i < weights.length; i++) {
    acc += weights[i]
    count = i + 1
    if (acc >= targetW) break
  }

  const progress = Math.max(0, Math.min(1, elapsed / singDur))
  const localPulse = 0.55 + 0.38 * Math.abs(Math.sin((elapsed / 260) * Math.PI))
  return {
    sung: chars.slice(0, count).join(''),
    rest: chars.slice(count).join(''),
    sungCount: count,
    progress,
    vocalEnergy: localPulse,
  }
}

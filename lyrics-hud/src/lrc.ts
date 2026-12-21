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

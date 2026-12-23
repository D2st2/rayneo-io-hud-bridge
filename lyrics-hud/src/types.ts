export type PlaybackMode = 'online' | 'pc'
export type HudLayoutMode = 'four' | 'triple' | 'dual' | 'bilingual'
export type FontScaleMode = 'normal' | 'large'
export type PlayStatus = 'playing' | 'paused' | 'stopped'

// Compact word-level karaoke tuple: [startMs, durationMs, text]
export type LyricWord = readonly [number, number, string]

export interface LyricLine {
  timeMs: number
  text: string
  trans?: string
  w?: readonly LyricWord[]
}

export interface QQSession {
  uin: string
  musickey: string
  cookie: string
  updatedAt: number
}

export interface QQPlaylistItem {
  disstid: string
  name: string
  songCount: number
  subtitle?: string
}

export interface QQTrackItem {
  index: number
  songmid: string
  songid: number
  mediaMid: string
  title: string
  artist: string
  durationMs: number
  isVip?: boolean
}

export interface PairingConfig {
  url: string
  fp: string
  host?: string
}

export interface CodexSessionRow {
  id: string
  title: string
  project: string
  running: boolean
  stage: string
  ctxPct: number
  updatedAtMs: number
}

export interface AgConversationRow {
  id: string
  title: string
  running: boolean
  runState: string
  model: string
  stepIndex: number
  lastTool: string
  contextTokens: number
  updatedAtMs: number
}

export interface AppSettings {
  layoutMode: HudLayoutMode
  fontScale: FontScaleMode
  headUpOnly: boolean
  invertWheel: boolean
  karaokeSweep: boolean
  rhythmWave: boolean
  offsetMs: number
  headBaselinePitchRad: number
}

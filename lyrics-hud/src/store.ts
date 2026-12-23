import {
  State,
  WebSocketClient,
  audioPlayback,
  clipboard,
  files,
  http,
  imageLoader,
  logger,
  performance,
  scanner,
  sensors,
  state,
  storage,
  timers,
  webSocketTrust,
  type ImageLoadTask,
  type PlaybackTarget,
  type SensorSubscription,
  type StorageValue,
  type TabController,
  type Timeout,
  type Unsubscribe,
} from 'rapp'
import { computeKaraokeSlice, findActiveLyricIndex, formatTimeMs, measureVisualUnits } from './lrc'
import {
  BUILTIN_CHARTS,
  fetchDaily30TracksDirect,
  fetchForYouTracksDirect,
  fetchPlaylistTracksDirect,
  fetchQQLoginQr,
  fetchTrackLyricsDirect,
  fetchTrackStreamUrlsDirect,
  fetchUserPlaylistsDirect,
  fetchWechatLoginQr,
  parseCookieToSession,
  pollQQLoginOnce,
  pollWechatLoginOnce,
} from './qqOnline'
import type {
  AgConversationRow,
  AppSettings,
  CodexSessionRow,
  FontScaleMode,
  HudLayoutMode,
  LyricLine,
  PairingConfig,
  PlayStatus,
  PlaybackMode,
  QQPlaylistItem,
  QQSession,
  QQTrackItem,
} from './types'

const STORAGE_QQ_SESSION_KEY = 'qq_session_v1'
const STORAGE_PAIRING_KEY = 'pc_pairing_v1'
const STORAGE_SETTINGS_KEY = 'hud_settings_v2'

const DEFAULT_SETTINGS: AppSettings = {
  layoutMode: 'four',
  fontScale: 'normal',
  headUpOnly: false,
  invertWheel: false,
  karaokeSweep: true,
  rhythmWave: true,
  offsetMs: 0,
  headBaselinePitchRad: 0,
}

@State
class WaveCanvasModel {
  phase = 0
  energy = 0.25
  playing = false
  enabled = true
}

function truncateVisual(input: string, maxUnits: number): string {
  const s = String(input || '').trim()
  if (!s) return ''
  let units = 0
  let out = ''
  for (const ch of s) {
    const w = ch.charCodeAt(0) > 127 ? 2 : 1
    if (units + w > maxUnits) return out + '…'
    units += w
    out += ch
  }
  return out
}

interface PrefetchedSlot {
  songmid: string
  path: string
  lines: LyricLine[]
}

export class LyricsHudStore {
  // === Reactive States for GlassesScene & PhoneScene ===
  readonly mode = state<PlaybackMode>('online')
  readonly modeBadge = state('在线')
  readonly playStatus = state<PlayStatus>('stopped')
  readonly playButtonLabel = state('播放')

  readonly trackTitle = state('QQ 音乐抬头歌词')
  readonly trackArtist = state('在手机点选歌单，或扫码连电脑')
  readonly trackHeader = state('⏸ QQ 音乐抬头歌词')
  readonly timeText = state('00:00 / 00:00')
  readonly progressValue = state(0)

  readonly prevLyric = state('')
  readonly currentLyric = state('打开手机「连电脑」或「歌单」即可显示歌词')
  readonly currentLyricSung = state('')
  readonly currentLyricRest = state('打开手机「连电脑」或「歌单」即可显示歌词')
  readonly currentLyricRestColor = state(0x44524d)
  readonly activeLineFontSize = state(18)
  readonly nextLyric = state('滚轮切歌 · 单击暂停/播放')
  readonly next2Lyric = state('')
  readonly hudSubLine = state('滚轮切歌 · 单击暂停/播放')
  readonly hudOpacity = state(1.0)
  readonly waveCanvas = state(new WaveCanvasModel())
  readonly waveRowHeight = state(18)

  // Layout & typography reactive states (no conditional UI branches needed!)
  readonly layoutMode = state<HudLayoutMode>('four')
  readonly layoutLabel = state('当前：四行沉浸')
  readonly fontScale = state<FontScaleMode>('normal')
  readonly fontLabel = state('字号：标准')
  readonly karaokeLabel = state('追显：逐字扫光')
  readonly waveLabel = state('波纹：已开启')
  readonly mainFontSize = state(20)
  readonly subFontSize = state(15)
  readonly prevFontSize = state(13)
  readonly extraFontSize = state(13)
  readonly prevRowHeight = state(18)
  readonly extraRowHeight = state(17)
  readonly subColor = state(0xb8e6d5)

  readonly headUpOnly = state(false)
  readonly headPoseText = state('抬头显示：常显（默认）')
  readonly invertWheel = state(false)
  readonly wheelDirLabel = state('滚轮方向：正向')
  readonly offsetLabel = state('偏移 0.0s')
  readonly lastKeyDebug = state('按键调试：转一下或按一下镜腿旋钮查看键码')

  // Online QQ Music Login & Playlist States
  readonly qqLoggedIn = state(false)
  readonly qqAccountText = state('未登录 · 点右侧「账号」扫码解锁全部歌单')
  readonly qrStatus = state('')
  readonly qrImageRes = state('')
  readonly playlists = state<QQPlaylistItem>([...BUILTIN_CHARTS])
  readonly selectedPlaylistName = state('🔥 QQ 音乐热歌榜')
  readonly selectedPlaylistCountText = state('')
  readonly tracks = state<QQTrackItem>([])
  readonly onlineStatusText = state('正在加载歌单...')
  readonly isDynamicMix = state(false)
  readonly audioRouteLabel = state('音频路由：检测中...')

  // PC Bridge States
  readonly pcConnected = state(false)
  readonly pcStatusText = state('未连接电脑 · 电脑运行 pc-bridge/start.bat 后扫码配对')

  // Single-Page Glasses Bottom 3-Layer Dock States (Codex Quota + AGY Quota + Live Tasks Bar)
  readonly hudCodexLine = state('Codex  等待连接电脑（5h / 周额度）')
  readonly hudCodexRight = state('—')
  readonly hudCodexColor = state(0x9dc2b6)
  readonly hudAgyLine = state('AGY  等待连接电脑（5h / 周额度）')
  readonly hudAgyRight = state('空闲')
  readonly hudAgyColor = state(0x9aaec2)
  readonly hudTaskLeft = state('任务：等待同步本机 Agent 状态...')
  readonly hudTaskRight = state('')
  readonly hudTaskLeftWidth = state(368)
  readonly hudTaskRightWidth = state(134)
  readonly hudTaskLeftColor = state(0x7c90a4)
  readonly hudTaskRightColor = state(0x7c90a4)
  readonly monClock = state('--:--')

  // Phone Monitor Page detailed states
  readonly codexRunLabel = state('等待连接电脑...')
  readonly codex5hLabel = state('5 小时额度')
  readonly codex5hVal = state('--%')
  readonly codex5hPct = state(0)
  readonly codex7dLabel = state('7 天额度')
  readonly codex7dVal = state('--%')
  readonly codex7dPct = state(0)
  readonly codexCtxText = state('上下文：--')
  readonly codexSessions = state<CodexSessionRow>([])

  readonly agRunLabel = state('等待连接电脑...')
  readonly ag5hLabel = state('Gemini 5 小时额度')
  readonly ag5hVal = state('--%')
  readonly ag5hPct = state(0)
  readonly ag7dLabel = state('Gemini 7 天额度')
  readonly ag7dVal = state('--%')
  readonly ag7dPct = state(0)
  readonly agTodayLabel = state('今日累计：--')
  readonly agQuotaNote = state('安装官方 agy CLI 并登录后自动同步 5h / 周剩余额度')
  readonly agConversations = state<AgConversationRow>([])

  // === Internal Runtime State ===
  private settings: AppSettings = { ...DEFAULT_SETTINGS }
  private qqSession: QQSession | null = null
  private qrPollActive = false
  private qrPollTimer: Timeout | null = null
  private qrLocalPath = ''
  private qrMode: 'qq' | 'wx' = 'qq'

  private pairing: PairingConfig | null = null
  private ws: WebSocketClient | null = null
  private wsUnsubs: Unsubscribe[] = []
  private reconnectTimer: Timeout | null = null
  private manualDisconnect = false

  // Active playback & lyric timeline
  private activeLines: LyricLine[] = []
  private basePositionMs = 0
  private baseWallMs = 0
  private durationMs = 0
  private currentLineIdx = -2
  private lastKaraokeCount = -1
  private lastWavePhase = 0
  private lastVocalEnergy = 0.3
  private tickTimer: Timeout | null = null
  private hintResetTimer: Timeout | null = null

  // Online audio streaming slots (double-buffer slot_0 / slot_1)
  private currentTrackIndex = -1
  private activeSlot = 0
  private playSeq = 0
  private playbackReqId: string | null = null
  private playbackUnsubs: Unsubscribe[] = []
  private preferredPlaybackTarget: PlaybackTarget = 'phone'
  private prefetched: PrefetchedSlot | null = null
  private prefetchingMid = ''
  private musicViewTabs: TabController | null = null
  private activePhonePage = 0
  private forYouPage = 1
  private activeSpecialMode: 'none' | 'foryou' | 'daily30' = 'none'

  // IMU Head-Up state
  private sensorSub: SensorSubscription | null = null
  private lastPitchRad = 0
  private headUpVisible = true
  private headDownSinceMs = 0

  private qrImageTask: ImageLoadTask | null = null
  private lastWheelActionMs = 0
  private lastDirectPressMs = 0
  private lastAcceptedPressMs = 0
  private initialized = false

  async init(): Promise<void> {
    if (this.initialized) return
    this.initialized = true

    await this.loadPersistedState()
    await this.setupAudioPlayback()
    this.startTicker()

    // Auto-connect saved PC bridge in background so both QQ Music SMTC & Codex/Gemini are ready immediately
    if (this.pairing) {
      this.mode.set('pc')
      this.modeBadge.set('PC')
      void this.connectToPc(this.pairing, true)
    }

    // Auto-load playlists & initial chart/user playlist
    await this.refreshQQPlaylists(true)

    if (this.settings.headUpOnly) {
      void this.enableHeadUpMonitor(true)
    }
  }

  private async loadPersistedState(): Promise<void> {
    try {
      const savedSettings = await storage.get<Record<string, StorageValue>>(STORAGE_SETTINGS_KEY)
      if (savedSettings) {
        const rawLayout = String(savedSettings.layoutMode || 'four')
        const normalizedLayout: HudLayoutMode =
          rawLayout === 'triple' || rawLayout === 'dual' || rawLayout === 'bilingual' ? rawLayout : 'four'
        this.settings = {
          layoutMode: normalizedLayout,
          fontScale: (savedSettings.fontScale as FontScaleMode) || 'normal',
          headUpOnly: Boolean(savedSettings.headUpOnly),
          invertWheel: Boolean(savedSettings.invertWheel),
          karaokeSweep: savedSettings.karaokeSweep === undefined ? true : Boolean(savedSettings.karaokeSweep),
          rhythmWave: savedSettings.rhythmWave === undefined ? true : Boolean(savedSettings.rhythmWave),
          offsetMs: Number(savedSettings.offsetMs || 0),
          headBaselinePitchRad: Number(savedSettings.headBaselinePitchRad || 0),
        }
      }
    } catch {}
    this.applySettingsToStates()
    this.updateLocalClock()

    try {
      const savedSession = await storage.get<Record<string, StorageValue>>(STORAGE_QQ_SESSION_KEY)
      if (savedSession && typeof savedSession.cookie === 'string' && savedSession.cookie) {
        this.qqSession = {
          uin: String(savedSession.uin || ''),
          musickey: String(savedSession.musickey || ''),
          cookie: savedSession.cookie,
          updatedAt: Number(savedSession.updatedAt || Date.now()),
        }
        this.updateAccountUi()
      }
    } catch {}

    try {
      const savedPair = await storage.get<Record<string, StorageValue>>(STORAGE_PAIRING_KEY)
      if (savedPair && typeof savedPair.url === 'string' && typeof savedPair.fp === 'string') {
        this.pairing = {
          url: savedPair.url,
          fp: savedPair.fp,
          host: typeof savedPair.host === 'string' ? savedPair.host : undefined,
        }
        this.pcStatusText.set(`已记住电脑 ${this.pairing.host || ''} · 点击「连接电脑」即可同步`)
      }
    } catch {}
  }

  private async persistSettings(): Promise<void> {
    try {
      await storage.set(STORAGE_SETTINGS_KEY, {
        layoutMode: this.settings.layoutMode,
        fontScale: this.settings.fontScale,
        headUpOnly: this.settings.headUpOnly,
        invertWheel: this.settings.invertWheel,
        karaokeSweep: this.settings.karaokeSweep,
        rhythmWave: this.settings.rhythmWave,
        offsetMs: this.settings.offsetMs,
        headBaselinePitchRad: this.settings.headBaselinePitchRad,
      })
    } catch {}
  }

  private async persistQQSession(): Promise<void> {
    if (!this.qqSession) {
      await storage.remove(STORAGE_QQ_SESSION_KEY).catch(() => {})
      return
    }
    await storage.set(STORAGE_QQ_SESSION_KEY, {
      uin: this.qqSession.uin,
      musickey: this.qqSession.musickey,
      cookie: this.qqSession.cookie,
      updatedAt: this.qqSession.updatedAt,
    }).catch(() => {})
  }

  attachMusicViewTabs(controller: TabController): void {
    this.musicViewTabs = controller
  }

  setActivePhonePage(page: number): void {
    this.activePhonePage = page
  }

  private updateAccountUi(): void {
    if (this.qqSession && (this.qqSession.uin || this.qqSession.musickey)) {
      this.qqLoggedIn.set(true)
      this.qqAccountText.set(`QQ 音乐已登录 · ${this.qqSession.uin || 'Cookie'}`)
      if (this.activePhonePage === 4) {
        this.openMusicHomeView()
      }
    } else {
      this.qqLoggedIn.set(false)
      this.qqAccountText.set('未登录 · 点右侧「账号」扫码解锁全部歌单')
    }
  }

  openMusicHomeView(): void {
    this.activePhonePage = 2
    this.musicViewTabs?.select(2)
  }

  openTracksView(): void {
    this.activePhonePage = 3
    this.musicViewTabs?.select(3)
  }

  openLoginView(): void {
    this.activePhonePage = 4
    this.musicViewTabs?.select(4)
  }

  private applySettingsToStates(): void {
    this.layoutMode.set(this.settings.layoutMode)
    this.fontScale.set(this.settings.fontScale)
    this.headUpOnly.set(this.settings.headUpOnly)
    this.invertWheel.set(this.settings.invertWheel)
    this.wheelDirLabel.set(this.settings.invertWheel ? '滚轮方向：已反转' : '滚轮方向：正向')

    const sec = (this.settings.offsetMs / 1000).toFixed(1)
    this.offsetLabel.set(`偏移 ${this.settings.offsetMs >= 0 ? '+' : ''}${sec}s`)

    const isLarge = this.settings.fontScale === 'large'
    this.fontLabel.set(isLarge ? '字号：大号' : '字号：标准')
    this.karaokeLabel.set(this.settings.karaokeSweep ? '追显：高反差扫光' : '追显：经典整行')
    this.waveLabel.set(this.settings.rhythmWave ? '波纹：已开启' : '波纹：已关闭')
    this.waveRowHeight.set(this.settings.rhythmWave ? 18 : 0)
    // Waveguide high-contrast luma: 30% dim (Y=77) for unsung vs 100% max (Y=255) for sung
    this.currentLyricRestColor.set(this.settings.karaokeSweep ? 0x44524d : 0xffffff)
    this.syncWaveCanvasState(false)

    if (this.settings.layoutMode === 'four') {
      this.layoutLabel.set('当前：四行沉浸')
      this.mainFontSize.set(isLarge ? 22 : 20)
      this.subFontSize.set(isLarge ? 16 : 14)
      this.prevFontSize.set(isLarge ? 14 : 13)
      this.extraFontSize.set(isLarge ? 14 : 13)
      this.prevRowHeight.set(isLarge ? 19 : 17)
      this.extraRowHeight.set(isLarge ? 18 : 16)
      this.subColor.set(0x667872)
    } else if (this.settings.layoutMode === 'triple') {
      this.layoutLabel.set('当前：三行滚动')
      this.mainFontSize.set(isLarge ? 23 : 20)
      this.subFontSize.set(isLarge ? 15 : 14)
      this.prevFontSize.set(isLarge ? 14 : 13)
      this.extraFontSize.set(12)
      this.prevRowHeight.set(22)
      this.extraRowHeight.set(0)
      this.subColor.set(0x667872)
    } else if (this.settings.layoutMode === 'bilingual') {
      this.layoutLabel.set('当前：双语翻译')
      this.mainFontSize.set(isLarge ? 25 : 22)
      this.subFontSize.set(isLarge ? 17 : 15)
      this.prevFontSize.set(13)
      this.extraFontSize.set(12)
      this.prevRowHeight.set(0)
      this.extraRowHeight.set(0)
      this.subColor.set(0x7c928a)
    } else {
      this.layoutLabel.set('当前：双行极简')
      this.mainFontSize.set(isLarge ? 27 : 24)
      this.subFontSize.set(isLarge ? 17 : 15)
      this.prevFontSize.set(13)
      this.extraFontSize.set(12)
      this.prevRowHeight.set(0)
      this.extraRowHeight.set(0)
      this.subColor.set(0x667872)
    }

    this.refreshDisplayedLyric(true)
  }

  // === Mode Switching ===
  setMode(next: PlaybackMode): void {
    if (this.mode.get() === next) return
    if (this.mode.get() === 'online' && this.playbackReqId) {
      void audioPlayback.stop(this.playbackReqId).catch(() => {})
      this.playbackReqId = null
    }
    this.mode.set(next)
    this.modeBadge.set(next === 'online' ? '在线' : 'PC')
    this.resetDefaultHint()
    if (next === 'pc') {
      if (this.pcConnected.get()) {
        this.sendWs({ type: 'request_state' })
      } else if (this.pairing) {
        void this.connectToPc(this.pairing, true)
      }
    }
  }

  // === Settings Controls ===
  setLayoutMode(next: HudLayoutMode): void {
    this.settings.layoutMode = next
    this.applySettingsToStates()
    this.updateLocalClock()
    void this.persistSettings()
    this.flashHint(this.layoutLabel.get().replace('当前：', ''))
  }

  setFontScale(next: FontScaleMode): void {
    this.settings.fontScale = next
    this.applySettingsToStates()
    this.updateLocalClock()
    void this.persistSettings()
    this.flashHint(this.fontLabel.get())
  }

  toggleInvertWheel(): void {
    this.settings.invertWheel = !this.settings.invertWheel
    this.applySettingsToStates()
    this.updateLocalClock()
    void this.persistSettings()
    this.flashHint(this.settings.invertWheel ? '滚轮反转' : '滚轮正向')
  }

  setKaraokeSweep(enabled: boolean): void {
    this.settings.karaokeSweep = enabled
    this.lastKaraokeCount = -1
    this.applySettingsToStates()
    void this.persistSettings()
    this.flashHint(enabled ? '逐字追显' : '经典整行')
  }

  setRhythmWave(enabled: boolean): void {
    this.settings.rhythmWave = enabled
    this.applySettingsToStates()
    void this.persistSettings()
    this.flashHint(enabled ? '波纹已开' : '波纹已关')
  }

  adjustOffset(deltaMs: number): void {
    this.settings.offsetMs = Math.max(-15000, Math.min(15000, this.settings.offsetMs + deltaMs))
    this.applySettingsToStates()
    this.updateLocalClock()
    void this.persistSettings()
    this.flashHint(this.offsetLabel.get())
  }

  resetOffset(): void {
    this.settings.offsetMs = 0
    this.applySettingsToStates()
    this.updateLocalClock()
    void this.persistSettings()
    this.flashHint('偏移归零')
  }

  async setHeadUpOnly(enabled: boolean): Promise<void> {
    this.settings.headUpOnly = enabled
    this.headUpOnly.set(enabled)
    void this.persistSettings()
    await this.enableHeadUpMonitor(enabled)
  }

  calibrateHeadBaseline(): void {
    this.settings.headBaselinePitchRad = this.lastPitchRad
    void this.persistSettings()
    this.headPoseText.set(`已校准平视 (${Math.round((this.lastPitchRad * 180) / Math.PI)}°)`)
    this.flashHint('已校准平视角度')
  }

  private async enableHeadUpMonitor(enabled: boolean): Promise<void> {
    if (this.sensorSub) {
      this.sensorSub.cancel()
      this.sensorSub = null
    }
    if (!enabled) {
      this.headUpVisible = true
      this.hudOpacity.set(1.0)
      this.headPoseText.set('抬头显示：常显（默认）')
      return
    }
    try {
      const motion = await sensors.deviceMotion({ kind: 'glasses' })
      if (!motion) {
        this.settings.headUpOnly = false
        this.headUpOnly.set(false)
        this.hudOpacity.set(1.0)
        this.headPoseText.set('当前设备不支持眼镜姿态传感器，保持常显')
        return
      }
      this.headPoseText.set('仅抬头时显示（抬头 >12° 亮起）')
      this.sensorSub = await motion.watch(data => {
        try {
          const euler = data.convertToEuler()
          const pitch = euler.x
          this.lastPitchRad = pitch
          const deltaDeg = ((pitch - this.settings.headBaselinePitchRad) * 180) / Math.PI
          const now = performance.now()
          if (deltaDeg >= 12) {
            this.headDownSinceMs = 0
            if (!this.headUpVisible) {
              this.headUpVisible = true
              this.hudOpacity.set(1.0)
            }
          } else if (deltaDeg <= 5) {
            if (this.headDownSinceMs === 0) this.headDownSinceMs = now
            if (this.headUpVisible && now - this.headDownSinceMs > 1800) {
              this.headUpVisible = false
              this.hudOpacity.set(0.02)
            }
          }
        } catch {}
      }, 250)
    } catch {
      this.settings.headUpOnly = false
      this.headUpOnly.set(false)
      this.hudOpacity.set(1.0)
      this.headPoseText.set('传感器权限未授权，保持常显')
    }
  }

  // === Standalone QQ / WeChat QR Login & Cookie Login ===
  private async showQrBytes(bytes: Uint8Array): Promise<void> {
    if (this.qrImageTask) {
      this.qrImageTask.dispose()
      this.qrImageTask = null
    }
    const task = imageLoader.registerImage(bytes)
    this.qrImageTask = task
    const resId = await task.result
    this.qrImageRes.set(resId)
  }

  private clearQrDisplay(): void {
    this.qrImageRes.set('')
    if (this.qrImageTask) {
      this.qrImageTask.dispose()
      this.qrImageTask = null
    }
  }

  async startQQQrLogin(): Promise<void> {
    this.stopQrPoll()
    this.qrMode = 'qq'
    this.clearQrDisplay()
    this.qrStatus.set('正在获取 QQ 登录二维码...')
    try {
      logger.info('[qq-login] fetching QQ QR')
      const bundle = await fetchQQLoginQr()
      this.qrLocalPath = bundle.localPath
      await this.showQrBytes(bundle.imageBytes)
      this.qrStatus.set('请截屏或点「保存二维码」→ 打开手机 QQ 扫相册确认登录...')
      this.qrPollActive = true
      void this.pollQQLoop(bundle.qrsig, bundle.ptqrtoken)
    } catch (err) {
      logger.error('[qq-login] fetch failed: ' + String(err))
      this.clearQrDisplay()
      this.qrStatus.set('获取 QQ 二维码失败：' + String(err))
    }
  }

  private async pollQQLoop(qrsig: string, ptqrtoken: number): Promise<void> {
    while (this.qrPollActive) {
      try {
        const res = await pollQQLoginOnce(qrsig, ptqrtoken)
        if (!this.qrPollActive) return
        this.qrStatus.set(res.message)
        if (res.status === 'success' && res.session) {
          this.qrPollActive = false
          this.clearQrDisplay()
          this.qqSession = res.session
          this.updateAccountUi()
          await this.persistQQSession()
          this.flashHint('QQ 登录成功！')
          await this.refreshQQPlaylists(true)
          return
        }
        if (res.status === 'expired' || res.status === 'refused') {
          this.qrPollActive = false
          return
        }
      } catch (err) {
        logger.warn('[qq-login] poll err: ' + String(err))
        this.qrStatus.set('等待确认中（如已确认请稍候）：' + String(err))
      }
      await new Promise<void>(resolve => {
        this.qrPollTimer = timers.setTimeout(() => resolve(), 1800)
      })
    }
  }

  async startWechatQrLogin(): Promise<void> {
    this.stopQrPoll()
    this.qrMode = 'wx'
    this.clearQrDisplay()
    this.qrStatus.set('正在获取微信登录二维码...')
    try {
      logger.info('[wx-login] fetching WX QR')
      const bundle = await fetchWechatLoginQr()
      this.qrLocalPath = bundle.localPath
      await this.showQrBytes(bundle.imageBytes)
      this.qrStatus.set('请截屏或点「保存二维码」→ 打开微信扫相册确认登录...')
      this.qrPollActive = true
      void this.pollWechatLoop(bundle.uuid)
    } catch (err) {
      logger.error('[wx-login] fetch failed: ' + String(err))
      this.clearQrDisplay()
      this.qrStatus.set('获取微信二维码失败：' + String(err))
    }
  }

  private async pollWechatLoop(uuid: string): Promise<void> {
    while (this.qrPollActive) {
      try {
        const res = await pollWechatLoginOnce(uuid)
        if (!this.qrPollActive) return
        this.qrStatus.set(res.message)
        if (res.status === 'success' && res.session) {
          this.qrPollActive = false
          this.clearQrDisplay()
          this.qqSession = res.session
          this.updateAccountUi()
          await this.persistQQSession()
          this.flashHint('微信登录成功！')
          await this.refreshQQPlaylists(true)
          return
        }
        if (res.status === 'expired' || res.status === 'refused') {
          this.qrPollActive = false
          return
        }
      } catch {
        // Retry briefly on transient timeout
      }
      await new Promise<void>(resolve => {
        this.qrPollTimer = timers.setTimeout(() => resolve(), 1500)
      })
    }
  }

  stopQrPoll(): void {
    this.qrPollActive = false
    if (this.qrPollTimer) {
      timers.clearTimeout(this.qrPollTimer)
      this.qrPollTimer = null
    }
  }

  async exportQrImage(): Promise<void> {
    if (!this.qrLocalPath) {
      this.qrStatus.set('请先点击「QQ 扫码登录」或「微信扫码登录」生成二维码')
      return
    }
    try {
      await files.exportFiles({ sources: [this.qrLocalPath] })
      const appName = this.qrMode === 'qq' ? '手机 QQ' : '微信'
      this.qrStatus.set(`✅ 已导出二维码，请打开 ${appName} → 扫一扫 → 相册选择确认登录`)
    } catch (err) {
      this.qrStatus.set('保存失败（也可直接手机截屏扫码）：' + String(err))
    }
  }

  async pasteCookieLogin(): Promise<void> {
    try {
      const clip = await clipboard.read()
      if (!clip || !clip.trim()) {
        this.qrStatus.set('剪贴板为空，请先复制 QQ 音乐 Cookie')
        return
      }
      const parsed = parseCookieToSession(clip)
      if (!parsed) {
        this.qrStatus.set('未识别到 uin 或 qqmusic_key / qm_keyst')
        return
      }
      this.stopQrPoll()
      this.clearQrDisplay()
      this.qrStatus.set('✅ Cookie 登录已保存，正在加载你的歌单...')
      this.qqSession = parsed
      this.updateAccountUi()
      await this.persistQQSession()
      await this.refreshQQPlaylists(true)
    } catch (err) {
      this.qrStatus.set('读取剪贴板失败：' + String(err))
    }
  }

  async logoutQQ(): Promise<void> {
    this.stopQrPoll()
    this.clearQrDisplay()
    this.qrStatus.set('已退出 QQ 音乐登录')
    this.qqSession = null
    this.updateAccountUi()
    await this.persistQQSession()
    await this.refreshQQPlaylists(true)
  }

  // === Playlists & Online Streaming Playback ===
  async refreshQQPlaylists(autoPreloadFirst: boolean): Promise<void> {
    this.onlineStatusText.set('正在拉取歌单列表...')
    try {
      const list = await fetchUserPlaylistsDirect(this.qqSession)
      this.playlists.set(list)
      this.onlineStatusText.set(`共 ${list.length} 个歌单`)
      if (autoPreloadFirst && list.length > 0) {
        await this.selectPlaylist(list[0], false)
      }
    } catch (err) {
      this.onlineStatusText.set('拉取歌单失败：' + String(err))
    }
  }

  async selectPlaylist(pl: QQPlaylistItem, openTracksView = true): Promise<void> {
    this.activeSpecialMode = 'none'
    this.isDynamicMix.set(false)
    this.selectedPlaylistName.set(pl.name)
    this.selectedPlaylistCountText.set(pl.songCount > 0 ? `${pl.songCount} 首` : '加载中...')
    if (openTracksView) {
      this.openTracksView()
    }
    this.onlineStatusText.set(`正在加载「${pl.name}」...`)
    try {
      const list = await fetchPlaylistTracksDirect(pl.disstid, this.qqSession)
      this.tracks.set(list)
      this.currentTrackIndex = -1
      this.prefetched = null
      this.selectedPlaylistCountText.set(`${list.length} 首`)
      this.onlineStatusText.set(`「${pl.name}」共 ${list.length} 首`)
      if (list.length > 0 && pl.songCount !== list.length) {
        this.playlists.update(prev =>
          prev.map(item => (item.disstid === pl.disstid ? { ...item, songCount: list.length } : item)),
        )
      }
    } catch (err) {
      this.onlineStatusText.set('加载歌单歌曲失败：' + String(err))
    }
  }

  async openForYou(autoPlayFirst = true): Promise<void> {
    this.activeSpecialMode = 'foryou'
    this.isDynamicMix.set(true)
    this.selectedPlaylistName.set('For You · 猜你喜欢')
    this.selectedPlaylistCountText.set('刷新中...')
    this.openTracksView()
    this.onlineStatusText.set('正在拉取「For You · 猜你喜欢」...')
    try {
      const list = await fetchForYouTracksDirect(this.qqSession, this.forYouPage)
      this.forYouPage = (this.forYouPage % 5) + 1
      this.tracks.set(list)
      this.currentTrackIndex = -1
      this.prefetched = null
      this.selectedPlaylistCountText.set(`${list.length} 首`)
      this.onlineStatusText.set(`For You 已推荐 ${list.length} 首`)
      if (autoPlayFirst && list.length > 0) {
        await this.playOnlineTrackAt(0)
      }
    } catch (err) {
      this.onlineStatusText.set('加载 For You 失败：' + String(err))
    }
  }

  async openDaily30(autoPlayFirst = false): Promise<void> {
    this.activeSpecialMode = 'daily30'
    this.isDynamicMix.set(true)
    this.selectedPlaylistName.set('Daily 30 · 每日 30 首')
    this.selectedPlaylistCountText.set('加载中...')
    this.openTracksView()
    this.onlineStatusText.set('正在拉取「每日 30 首」...')
    try {
      const list = await fetchDaily30TracksDirect(this.qqSession)
      this.tracks.set(list)
      this.currentTrackIndex = -1
      this.prefetched = null
      this.selectedPlaylistCountText.set(`${list.length} 首`)
      this.onlineStatusText.set(`每日 30 首 · 共 ${list.length} 首`)
      if (autoPlayFirst && list.length > 0) {
        await this.playOnlineTrackAt(0)
      }
    } catch (err) {
      this.onlineStatusText.set('加载每日 30 首失败：' + String(err))
    }
  }

  async refreshActiveTrackList(): Promise<void> {
    if (this.activeSpecialMode === 'foryou') {
      await this.openForYou(false)
    } else if (this.activeSpecialMode === 'daily30') {
      await this.openDaily30(false)
    } else {
      await this.refreshQQPlaylists(false)
    }
  }

  private async setupAudioPlayback(): Promise<void> {
    try {
      const caps = await audioPlayback.capabilities()
      const phone = caps.targets.find(t => t.target === 'phone' && t.available)
      const any = caps.targets.find(t => t.available)
      this.preferredPlaybackTarget = phone?.target ?? any?.target ?? 'phone'
      const summary = caps.targets
        .map(t => `${t.target}:${t.available ? t.routeKind : 'unavailable'}`)
        .join(', ')
      this.audioRouteLabel.set(`宿主可用音频通道：${summary || 'phone'}`)
    } catch {
      this.preferredPlaybackTarget = 'phone'
      this.audioRouteLabel.set('宿主音频通道：phone（默认扬声器）')
    }

    this.playbackUnsubs.push(
      audioPlayback.onRoute(route => {
        this.audioRouteLabel.set(
          `当前输出：${route.actualRoute} (${route.target} · ${route.guaranteeLevel})`,
        )
      }),
      audioPlayback.onProgress(ev => {
        if (this.mode.get() !== 'online' || ev.requestId !== this.playbackReqId) return
        this.basePositionMs = ev.positionMs
        this.baseWallMs = performance.now()
        if (ev.durationMs > 0) this.durationMs = ev.durationMs
        this.refreshDisplayedLyric(false)
      }),
      audioPlayback.onState(ev => {
        if (this.mode.get() !== 'online' || ev.requestId !== this.playbackReqId) return
        if (ev.state === 'playing') {
          this.setPlayStatus('playing')
        } else if (ev.state === 'paused') {
          this.setPlayStatus('paused')
        } else if (ev.state === 'completed') {
          this.playbackReqId = null
          void this.nextTrack()
        } else if (ev.state === 'failed' || ev.state === 'cancelled') {
          this.playbackReqId = null
          this.setPlayStatus('stopped')
        }
      }),
    )
  }

  private async downloadAudioToSlot(track: QQTrackItem, slot: number): Promise<string | null> {
    const resolved = await fetchTrackStreamUrlsDirect(track, this.qqSession, 'mp3')
    if (!resolved || resolved.urls.length === 0) return null

    await files.promises.mkdir('stream', { recursive: true })
    const localPath = `stream/slot_${slot}.${resolved.ext}`

    for (const url of resolved.urls) {
      try {
        const task = http.downloadFile({
          url,
          path: localPath,
          overwrite: true,
          headers: { Referer: 'https://y.qq.com/' },
        })
        const done = await task.done
        if (done.statusCode >= 200 && done.statusCode < 300 && (done.size ?? 0) > 4096) {
          return localPath
        }
      } catch {
        // Try next HTTPS CDN mirror
      }
    }
    return null
  }

  async playOnlineTrackAt(index: number): Promise<void> {
    const list = this.tracks.get()
    if (index < 0 || index >= list.length) return
    const track = list[index]

    this.setMode('online')
    this.currentTrackIndex = index
    const mySeq = ++this.playSeq

    if (this.playbackReqId) {
      await audioPlayback.stop(this.playbackReqId).catch(() => {})
      this.playbackReqId = null
    }

    // Fast path: pre-buffered next track starts immediately!
    if (this.prefetched && this.prefetched.songmid === track.songmid) {
      const hit = this.prefetched
      this.prefetched = null
      this.setTrackDisplay(track.title, track.artist, 'playing', 0, track.durationMs, hit.lines)
      this.onlineStatusText.set(`▶ 正在播放：${track.title}`)
      await this.startPlaybackFile(hit.path, track, mySeq)
      void this.prefetchNextTrack(index)
      return
    }

    this.setTrackDisplay(track.title, track.artist, 'paused', 0, track.durationMs, [])
    this.setPlainCurrentLine(`正在缓冲：${track.title}`)
    this.hudSubLine.set(track.artist)
    this.flashHint(`⏳ ${track.title}`)
    this.onlineStatusText.set(`正在缓冲：${track.title}...`)

    const slot = this.activeSlot
    this.activeSlot = slot === 0 ? 1 : 0

    const [audioPath, lines] = await Promise.all([
      this.downloadAudioToSlot(track, slot),
      fetchTrackLyricsDirect(track, this.qqSession),
    ])

    if (mySeq !== this.playSeq) return

    if (!audioPath) {
      this.setTrackDisplay(track.title, track.artist, 'stopped', 0, track.durationMs, lines)
      this.setPlainCurrentLine('该曲需登录 QQ 音乐会员/绿钻，滚轮切下一首')
      this.onlineStatusText.set(`无法播放「${track.title}」：请确认账号权限`)
      return
    }

    this.setTrackDisplay(track.title, track.artist, 'playing', 0, track.durationMs, lines)
    if (lines.length === 0) {
      this.setPlainCurrentLine(`${track.title} · 暂无同步歌词`)
      this.hudSubLine.set(track.artist)
    }
    this.onlineStatusText.set(`▶ 正在播放：${track.title}`)

    await this.startPlaybackFile(audioPath, track, mySeq)
    void this.prefetchNextTrack(index)
  }

  private async startPlaybackFile(localPath: string, track: QQTrackItem, seq: number): Promise<void> {
    try {
      const req = await audioPlayback.playFile({
        path: localPath,
        targets: [this.preferredPlaybackTarget],
        conflict: 'interrupt',
        onTargetLoss: 'continueSelected',
      })
      if (seq !== this.playSeq) {
        await audioPlayback.stop(req.requestId).catch(() => {})
        return
      }
      this.playbackReqId = req.requestId
      if (req.durationMs > 0) this.durationMs = req.durationMs
      this.basePositionMs = req.positionMs || 0
      this.baseWallMs = performance.now()
      this.setPlayStatus('playing')
    } catch (err) {
      this.setPlayStatus('stopped')
      this.onlineStatusText.set(`播放失败 (${track.title}): ${String(err)}`)
    }
  }

  private async prefetchNextTrack(currentIdx: number): Promise<void> {
    const list = this.tracks.get()
    if (list.length <= 1) return
    const nextIdx = (currentIdx + 1) % list.length
    const nextTrack = list[nextIdx]
    if (!nextTrack || this.prefetchingMid === nextTrack.songmid) return
    if (this.prefetched?.songmid === nextTrack.songmid) return

    this.prefetchingMid = nextTrack.songmid
    try {
      const slot = this.activeSlot
      const [path, lines] = await Promise.all([
        this.downloadAudioToSlot(nextTrack, slot),
        fetchTrackLyricsDirect(nextTrack, this.qqSession),
      ])
      if (path && this.mode.get() === 'online') {
        this.prefetched = { songmid: nextTrack.songmid, path, lines }
        this.activeSlot = slot === 0 ? 1 : 0
      }
    } catch {
      // Prefetch is best-effort
    } finally {
      if (this.prefetchingMid === nextTrack.songmid) this.prefetchingMid = ''
    }
  }

  // === Glasses Dial & Playback Controls (Works identically in Online & PC modes!) ===
  recordKeyDebug(desc: string): void {
    this.lastKeyDebug.set(`按键调试：${desc}`)
  }

  handleDialStep(direction: 'next' | 'prev'): void {
    const now = performance.now()
    if (now - this.lastWheelActionMs < 320) return
    this.lastWheelActionMs = now

    const effective = this.settings.invertWheel
      ? (direction === 'next' ? 'prev' : 'next')
      : direction

    // Wake HUD on dial interaction
    this.hudOpacity.set(1.0)
    this.headUpVisible = true
    this.headDownSinceMs = 0

    if (effective === 'next') void this.nextTrack()
    else void this.prevTrack()
  }

  handleDialPress(source: 'key' | 'touch' | 'click' = 'key'): void {
    const now = performance.now()

    // Deduplicate click fallback fired alongside KeyEvent/TouchEvent for the same tap
    if (source === 'click' && now - this.lastDirectPressMs < 150) return
    if (source !== 'click') this.lastDirectPressMs = now

    // Debounce mechanical press bounce
    if (now - this.lastAcceptedPressMs < 220) return
    this.lastAcceptedPressMs = now

    this.hudOpacity.set(1.0)
    this.headUpVisible = true
    this.headDownSinceMs = 0

    void this.togglePlayPause()
  }

  async nextTrack(): Promise<void> {
    if (this.mode.get() === 'pc') {
      if (!this.pcConnected.get()) {
        this.flashHint('尚未连接电脑')
        return
      }
      this.sendWs({ type: 'control', action: 'next' })
      this.flashHint('⏭ 下一首')
      return
    }
    const list = this.tracks.get()
    if (list.length === 0) {
      this.flashHint('请先在手机选择一个歌单')
      return
    }
    const nextIdx = (this.currentTrackIndex + 1) % list.length
    this.flashHint(`⏭ ${list[nextIdx].title}`)
    await this.playOnlineTrackAt(nextIdx)
  }

  async prevTrack(): Promise<void> {
    if (this.mode.get() === 'pc') {
      if (!this.pcConnected.get()) {
        this.flashHint('尚未连接电脑')
        return
      }
      this.sendWs({ type: 'control', action: 'prev' })
      this.flashHint('⏮ 上一首')
      return
    }
    const list = this.tracks.get()
    if (list.length === 0) {
      this.flashHint('请先在手机选择一个歌单')
      return
    }
    const prevIdx = this.currentTrackIndex <= 0 ? list.length - 1 : this.currentTrackIndex - 1
    this.flashHint(`⏮ ${list[prevIdx].title}`)
    await this.playOnlineTrackAt(prevIdx)
  }

  async togglePlayPause(): Promise<void> {
    if (this.mode.get() === 'pc') {
      if (!this.pcConnected.get()) {
        this.flashHint('尚未连接电脑')
        return
      }
      this.sendWs({ type: 'control', action: 'toggle' })
      this.flashHint(this.playStatus.get() === 'playing' ? '⏸ 已暂停' : '▶ 继续播放')
      return
    }
    const list = this.tracks.get()
    if (list.length === 0) {
      this.flashHint('请先在手机选择一个歌单')
      return
    }
    if (!this.playbackReqId) {
      await this.playOnlineTrackAt(Math.max(0, this.currentTrackIndex))
      return
    }
    if (this.playStatus.get() === 'playing') {
      await audioPlayback.pause(this.playbackReqId).catch(() => {})
      this.basePositionMs = this.computeCurrentPositionMs()
      this.baseWallMs = performance.now()
      this.setPlayStatus('paused')
      this.flashHint('⏸ 已暂停')
    } else {
      await audioPlayback.resume(this.playbackReqId).catch(() => {})
      this.baseWallMs = performance.now()
      this.setPlayStatus('playing')
      this.flashHint('▶ 继续播放')
    }
  }

  // === PC Bridge Connection (WSS + webSocketTrust) ===
  async scanAndPairPc(): Promise<void> {
    try {
      const caps = await scanner.capabilities()
      if (!caps.available) {
        this.pcStatusText.set('当前设备不支持扫码，请用「粘贴配对码」')
        return
      }
      const res = await scanner.scan({ formats: ['qrCode'] })
      if (!res || !res.text) return
      await this.applyPairingText(res.text)
    } catch (err) {
      this.pcStatusText.set('扫码失败：' + String(err))
    }
  }

  async pasteAndPairPc(): Promise<void> {
    try {
      const clip = await clipboard.read()
      if (!clip || !clip.trim()) {
        this.pcStatusText.set('剪贴板为空，请先在电脑配对页复制')
        return
      }
      await this.applyPairingText(clip)
    } catch (err) {
      this.pcStatusText.set('读取剪贴板失败：' + String(err))
    }
  }

  private async applyPairingText(raw: string): Promise<void> {
    try {
      const parsed = JSON.parse(raw.trim()) as Partial<PairingConfig>
      if (!parsed.url || !parsed.fp || !/^wss:\/\//i.test(parsed.url) || !/^[a-f0-9]{64}$/i.test(parsed.fp)) {
        this.pcStatusText.set('无效的配对码格式')
        return
      }
      const cfg: PairingConfig = { url: parsed.url, fp: parsed.fp.toLowerCase(), host: parsed.host }
      this.pairing = cfg
      await storage.set(STORAGE_PAIRING_KEY, { url: cfg.url, fp: cfg.fp, host: cfg.host || '' })
      this.setMode('pc')
      await this.connectToPc(cfg, false)
    } catch {
      this.pcStatusText.set('配对码解析失败')
    }
  }

  async reconnectPc(): Promise<void> {
    if (!this.pairing) {
      this.pcStatusText.set('尚未配对电脑，请先扫码')
      return
    }
    this.setMode('pc')
    await this.connectToPc(this.pairing, false)
  }

  async disconnectPc(): Promise<void> {
    this.manualDisconnect = true
    this.clearReconnectTimer()
    this.teardownWs()
    this.pcConnected.set(false)
    this.pcStatusText.set('已断开电脑连接')
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      timers.clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private teardownWs(): void {
    for (const off of this.wsUnsubs) off()
    this.wsUnsubs = []
    if (this.ws) {
      void this.ws.close().catch(() => {})
      this.ws = null
    }
  }

  private async connectToPc(cfg: PairingConfig, silent: boolean): Promise<void> {
    this.manualDisconnect = false
    this.clearReconnectTimer()
    this.teardownWs()
    this.pcStatusText.set(`正在连接电脑 ${cfg.host || ''}...`)

    try {
      await webSocketTrust.authorize({ url: cfg.url, certificateSha256: cfg.fp })
      const client = new WebSocketClient()
      this.ws = client

      this.wsUnsubs.push(
        client.onMessage(msg => {
          if (typeof msg === 'string') this.handleWsMessage(msg)
        }),
        client.onError(err => logger.warn('WSS error: ' + err.code)),
        client.onClose(ev => {
          this.pcConnected.set(false)
          if (this.ws === client) {
            this.pcStatusText.set(`连接已断开 (${ev.reason})`)
            if (!this.manualDisconnect && this.pairing) {
              this.clearReconnectTimer()
              this.reconnectTimer = timers.setTimeout(() => {
                if (!this.manualDisconnect && this.pairing) {
                  void this.connectToPc(this.pairing, true)
                }
              }, 3500)
            }
          }
        }),
      )

      await client.connect({ url: cfg.url, certificateSha256: cfg.fp, connectTimeoutMs: 8000 })
      this.pcConnected.set(true)
      this.pcStatusText.set(`✅ 已连电脑 ${cfg.host || ''} · QQ 音乐 + Codex/AGY 看板已同步`)
      if (!silent) this.flashHint('已连电脑桥接')
      this.sendWs({ type: 'request_state' })
    } catch (err) {
      this.pcConnected.set(false)
      this.pcStatusText.set(`连接电脑失败 (${String(err)})，请确认 pc-bridge 已启动且同一 Wi-Fi`)
    }
  }

  private sendWs(obj: Record<string, unknown>): void {
    if (!this.ws || this.ws.state !== 'open') return
    void this.ws.send(JSON.stringify(obj)).catch(() => {})
  }

  private handleWsMessage(raw: string): void {
    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(raw) as Record<string, unknown>
    } catch {
      return
    }

    if (msg.type === 'hello') {
      if (msg.monitor && typeof msg.monitor === 'object') {
        this.applyMonitorSnapshot(msg.monitor as Record<string, unknown>)
      }
      if (this.mode.get() === 'pc') {
        const st = msg.state as Record<string, unknown> | undefined
        const lrc = msg.lyrics as { lines?: LyricLine[] } | undefined
        if (st) this.applyPcPlayback(st, Array.isArray(lrc?.lines) ? lrc.lines : undefined)
      }
      return
    }

    if (msg.type === 'monitor') {
      if (msg.monitor && typeof msg.monitor === 'object') {
        this.applyMonitorSnapshot(msg.monitor as Record<string, unknown>)
      }
      return
    }

    if (this.mode.get() !== 'pc') return

    if (msg.type === 'playback') {
      const st = msg.state as Record<string, unknown> | undefined
      if (st) {
        this.applyPcPlayback(st, msg.lyricsLoading ? [] : undefined)
        if (msg.lyricsLoading) {
          this.setPlainCurrentLine('正在匹配同步歌词...')
          this.hudSubLine.set('')
        }
      }
    } else if (msg.type === 'lyrics') {
      const lines = Array.isArray(msg.lines) ? (msg.lines as LyricLine[]) : []
      this.activeLines = lines
      this.currentLineIdx = -2
      this.lastKaraokeCount = -1
      if (lines.length === 0) {
        this.setPlainCurrentLine(`${this.trackTitle.get()} · 暂无同步歌词`)
        this.hudSubLine.set(this.trackArtist.get())
      } else {
        this.refreshDisplayedLyric(true)
      }
    }
  }

  // === Codex / Antigravity Progress & Quota Monitor (Unified Single-Page Dock + Phone Cards) ===
  requestMonitorRefresh(): void {
    if (!this.pcConnected.get()) {
      this.codexRunLabel.set('未连接电脑 · 请先在「连电脑」页扫码')
      this.agRunLabel.set('未连接电脑')
      return
    }
    this.sendWs({ type: 'request_monitor' })
    this.flashHint('已刷新')
  }

  private fmtTok(n: number): string {
    if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`
    if (n >= 1000) return `${(n / 1000).toFixed(1)}K`
    return String(n || 0)
  }

  private applyMonitorSnapshot(snap: Record<string, unknown>): void {
    this.monClock.set(String(snap.clock || '--:--'))

    // === Codex Data (Phone Cards + Detailed Single-Line Glasses Dock + Dual Bars) ===
    const codex = (snap.codex || {}) as Record<string, unknown>
    const p5 = codex.primary as Record<string, unknown> | null | undefined
    const p7 = codex.secondary as Record<string, unknown> | null | undefined
    const active = codex.activeSession as Record<string, unknown> | null | undefined
    const cRunning = Boolean(codex.running)
    const cStage = String(codex.stage || '空闲')
    const cPlan = String(codex.planType || '')
    this.codexRunLabel.set(
      codex.available
        ? (cRunning ? `▶ 运行中 · ${cStage}` : `空闲${cPlan ? ' · ' + cPlan : ''}`)
        : '未检测到本机 Codex',
    )
    const rem5 = p5 ? Number(p5.remainingPercent || 0) : 0
    const used5 = p5 ? Number(p5.usedPercent || 0) : 0
    const reset5 = p5 ? String(p5.resetInText || '') : ''
    if (p5) {
      this.codex5hLabel.set(`5 小时额度（${reset5}后重置）`)
      this.codex5hVal.set(`剩 ${rem5}% / 已用 ${used5}%`)
      this.codex5hPct.set(rem5)
    } else {
      this.codex5hLabel.set('5 小时额度')
      this.codex5hVal.set('暂无数据')
      this.codex5hPct.set(0)
    }

    const rem7 = p7 ? Number(p7.remainingPercent || 0) : 0
    const used7 = p7 ? Number(p7.usedPercent || 0) : 0
    const reset7 = p7 ? String(p7.resetInText || '') : ''
    if (p7) {
      this.codex7dLabel.set(`7 天额度（${reset7}后重置）`)
      this.codex7dVal.set(`剩 ${rem7}% / 已用 ${used7}%`)
      this.codex7dPct.set(rem7)
    } else {
      this.codex7dLabel.set('7 天额度')
      this.codex7dVal.set('暂无数据')
      this.codex7dPct.set(0)
    }

    if (active) {
      this.codexCtxText.set(
        `当前会话：${String(active.title || '')} · CTX ${Number(active.ctxPct || 0)}% (${this.fmtTok(Number(active.ctxUsed || 0))}/${this.fmtTok(Number(active.ctxWindow || 0))})`,
      )
    } else {
      this.codexCtxText.set('暂无活跃 Codex 会话')
    }
    this.codexSessions.set(Array.isArray(codex.sessions) ? (codex.sessions as CodexSessionRow[]) : [])

    // Layer 1: Pure Codex Quota Row (never crowded by long task names!)
    const codexList = Array.isArray(codex.sessions) ? (codex.sessions as CodexSessionRow[]) : []
    const codexRunningList = codexList.filter(s => s.running)
    if (!codex.available) {
      this.hudCodexLine.set('Codex  未检测到本机会话')
      this.hudCodexRight.set('—')
      this.hudCodexColor.set(0x7c948c)
    } else {
      const q5 = p5 ? `5h剩${rem5}%${reset5 ? `(${reset5})` : ''}` : '5h--'
      const q7 = p7 ? `周剩${rem7}%${reset7 ? `(${reset7})` : ''}` : '周--'
      this.hudCodexLine.set(`Codex  ${q5}   ${q7}`)
      const ctxPart = active ? `CTX ${Number(active.ctxPct || 0)}%` : (cPlan || '')
      this.hudCodexRight.set(
        cRunning
          ? `▶${truncateVisual(cStage, 6)}${active ? ` ${Number(active.ctxPct || 0)}%` : ''}`
          : (ctxPart ? `空闲 · ${ctxPart}` : '空闲'),
      )
      this.hudCodexColor.set(cRunning ? 0x02e5a0 : 0x9dc2b6)
    }

    // === Antigravity Data (Phone Cards + Pure AGY Quota Row + Dual Bars) ===
    const ag = (snap.antigravity || {}) as Record<string, unknown>
    const agRunning = Boolean(ag.running)
    const agCount = Number(ag.runningCount || 0)
    const todayTurns = Number(ag.todayTurns || 0)
    const todayOutTok = Number(ag.todayOutputTokens || 0)
    const agActive = ag.activeConversation as AgConversationRow | null | undefined
    const agList = Array.isArray(ag.conversations) ? (ag.conversations as AgConversationRow[]) : []
    const ag5 = ag.primary as Record<string, unknown> | null | undefined
    const ag7 = ag.secondary as Record<string, unknown> | null | undefined
    const agRem5 = ag5 ? Number(ag5.remainingPercent || 0) : 0
    const agUsed5 = ag5 ? Number(ag5.usedPercent || 0) : 0
    const agReset5 = ag5 ? String(ag5.resetInText || '') : ''
    const agRem7 = ag7 ? Number(ag7.remainingPercent || 0) : 0
    const agUsed7 = ag7 ? Number(ag7.usedPercent || 0) : 0
    const agReset7 = ag7 ? String(ag7.resetInText || '') : ''

    this.agRunLabel.set(
      ag.available
        ? (agRunning ? `▶ 运行中 (${agCount})` : '全部空闲')
        : '未检测到活跃对话',
    )
    if (ag5) {
      this.ag5hLabel.set(agReset5 ? `Gemini 5 小时额度（${agReset5}后重置）` : 'Gemini 5 小时额度')
      this.ag5hVal.set(`剩 ${agRem5}% / 已用 ${agUsed5}%`)
      this.ag5hPct.set(agRem5)
    } else {
      this.ag5hLabel.set('Gemini 5 小时额度')
      this.ag5hVal.set('未安装 agy CLI')
      this.ag5hPct.set(0)
    }
    if (ag7) {
      this.ag7dLabel.set(agReset7 ? `Gemini 7 天额度（${agReset7}后重置）` : 'Gemini 7 天额度')
      this.ag7dVal.set(`剩 ${agRem7}% / 已用 ${agUsed7}%`)
      this.ag7dPct.set(agRem7)
    } else {
      this.ag7dLabel.set('Gemini 7 天额度')
      this.ag7dVal.set('暂无数据')
      this.ag7dPct.set(0)
    }
    this.agTodayLabel.set(
      `今日累计：${todayTurns} 轮 · 输出 ${this.fmtTok(todayOutTok)} tokens`,
    )
    this.agQuotaNote.set(String(ag.quotaNote || '安装官方 agy CLI 并登录后自动显示 5h / 周剩余额度'))
    this.agConversations.set(agList)

    // Layer 2: Pure AGY Quota Row + Running Count (never crowded by long task names!)
    const hasAgQuota = Boolean(ag5 || ag7)
    if (hasAgQuota) {
      const aq5 = ag5 ? `5h剩${agRem5}%${agReset5 ? `(${agReset5})` : ''}` : '5h--'
      const aq7 = ag7 ? `周剩${agRem7}%${agReset7 ? `(${agReset7})` : ''}` : '周--'
      this.hudAgyLine.set(`AGY    ${aq5}   ${aq7}`)
      this.hudAgyRight.set(agRunning ? `▶运行×${agCount}` : `今日${todayTurns}轮`)
      this.hudAgyColor.set(agRunning ? 0xc8baff : 0xaabbe0)
    } else {
      this.hudAgyLine.set(`AGY    今日 ${todayTurns} 轮 · 输出 ${this.fmtTok(todayOutTok)}`)
      this.hudAgyRight.set(agRunning ? `▶运行×${agCount}` : '空闲')
      this.hudAgyColor.set(agRunning ? 0xc8baff : 0x7c90a4)
    }

    // Layer 3: Dedicated Full-Width Live Tasks Bar (cleanly shows 1 full title OR 2 parallel running tasks!)
    interface RunningTaskEntry {
      engine: 'AGY' | 'Codex'
      title: string
      detail: string
      color: number
    }
    const runningTasks: RunningTaskEntry[] = []
    for (const c of agList) {
      if (c.running) {
        const tool = c.lastTool && c.lastTool !== '空闲' ? truncateVisual(c.lastTool, 12) : '运行中'
        const step = c.stepIndex > 0 ? `${c.stepIndex}步` : ''
        runningTasks.push({
          engine: 'AGY',
          title: String(c.title || '对话'),
          detail: [tool, step].filter(Boolean).join('·'),
          color: 0xd8ceff,
        })
      }
    }
    for (const s of codexRunningList) {
      runningTasks.push({
        engine: 'Codex',
        title: String(s.title || s.project || '会话'),
        detail: `${s.stage || '运行中'}·${s.ctxPct}%`,
        color: 0x6ef5c8,
      })
    }

    if (runningTasks.length >= 2) {
      // Two (or more) parallel running tasks -> balanced 250px + 250px full-title slots!
      const t1 = runningTasks[0]
      const t2 = runningTasks[1]
      const extraSuffix = runningTasks.length > 2 ? ` +${runningTasks.length - 2}` : ''
      this.hudTaskLeftWidth.set(250)
      this.hudTaskRightWidth.set(250)
      this.hudTaskLeft.set(`▶1 ${truncateVisual(t1.title, 34)}`)
      this.hudTaskRight.set(`▶2 ${truncateVisual(t2.title, extraSuffix ? 28 : 34)}${extraSuffix}`)
      this.hudTaskLeftColor.set(t1.color)
      this.hudTaskRightColor.set(t2.color)
    } else if (runningTasks.length === 1) {
      // Single running task -> wide 366px full title + 136px live tool/step right badge!
      const t1 = runningTasks[0]
      this.hudTaskLeftWidth.set(366)
      this.hudTaskRightWidth.set(136)
      this.hudTaskLeft.set(`▶ ${t1.engine} · ${truncateVisual(t1.title, 48)}`)
      this.hudTaskRight.set(t1.detail)
      this.hudTaskLeftColor.set(t1.color)
      this.hudTaskRightColor.set(t1.color)
    } else {
      // All idle -> show most recent task cleanly + today's output stats
      const recentTitle = agActive?.title || active?.title || ''
      this.hudTaskLeftWidth.set(350)
      this.hudTaskRightWidth.set(152)
      this.hudTaskLeft.set(
        recentTitle ? `空闲 · 最近: ${truncateVisual(String(recentTitle), 40)}` : '全部 Agent 空闲',
      )
      this.hudTaskRight.set(`今日 ${todayTurns}轮 · 出${this.fmtTok(todayOutTok)}`)
      this.hudTaskLeftColor.set(0x7c90a4)
      this.hudTaskRightColor.set(0x7c90a4)
    }
  }

  private applyPcPlayback(st: Record<string, unknown>, replaceLines?: LyricLine[]): void {
    const hasSession = Boolean(st.hasSession)
    const title = String(st.title || '')
    const artist = String(st.artist || '')
    const status = (st.status as PlayStatus) || 'stopped'
    const rawPosMs = Number(st.positionMs || 0)
    const durationMs = Number(st.durationMs || 0)

    if (!hasSession || !title) {
      this.setTrackDisplay('电脑未播放音乐', '请在电脑打开 QQ 音乐（设置勾选 SMTC）', 'stopped', 0, 0, [])
      return
    }

    // Small lead compensation (~180ms) for LAN WSS + iPhone -> RayNeo BLE delivery while actively playing
    const compensatedPosMs = status === 'playing'
      ? (durationMs > 0 ? Math.min(durationMs, rawPosMs + 180) : rawPosMs + 180)
      : rawPosMs

    const sameTrack = this.trackTitle.get() === title && this.trackArtist.get() === artist
    const samePlaying = sameTrack && this.playStatus.get() === 'playing' && status === 'playing'

    if (samePlaying && replaceLines === undefined) {
      this.durationMs = Math.max(0, durationMs)
      const localPos = this.computeCurrentPositionMs()
      const drift = compensatedPosMs - localPos
      if (Math.abs(drift) < 120) {
        // Within 120ms: keep butter-smooth local clock untouched
        return
      }
      if (Math.abs(drift) < 420) {
        // Soft PLL nudge: converge gently without backward line flicker
        this.basePositionMs = Math.max(0, this.basePositionMs + Math.round(drift * 0.35))
        this.refreshDisplayedLyric(false)
        return
      }
      // Large jump (seek / pause recovery): snap immediately
    }

    this.setTrackDisplay(title, artist, status, compensatedPosMs, durationMs, replaceLines)
  }

  // === Timeline Ticker & Display Sync ===
  private fitActiveLineFontSize(text: string): number {
    const base = this.mainFontSize.get()
    const units = measureVisualUnits(text)
    if (units <= 38) return base
    if (units <= 46) return Math.max(16, base - 2)
    if (units <= 56) return Math.max(15, base - 4)
    return 14
  }

  private setPlainCurrentLine(text: string): void {
    this.currentLyric.set(text)
    this.currentLyricSung.set('')
    this.currentLyricRest.set(text)
    this.activeLineFontSize.set(this.fitActiveLineFontSize(text))
    this.lastKaraokeCount = -1
  }

  private syncWaveCanvasState(advancePhase: boolean): void {
    const playing = this.playStatus.get() === 'playing'
    const enabled = this.settings.rhythmWave
    if (advancePhase && playing && enabled) {
      this.lastWavePhase = (this.lastWavePhase + 0.42) % 628.318
    }
    this.waveCanvas.update(draft => {
      draft.phase = this.lastWavePhase
      draft.energy = playing ? this.lastVocalEnergy : 0.15
      draft.playing = playing
      draft.enabled = enabled
    })
  }

  private setPlayStatus(status: PlayStatus): void {
    const changed = this.playStatus.get() !== status
    this.playStatus.set(status)
    this.playButtonLabel.set(status === 'playing' ? '暂停' : '播放')
    const icon = status === 'playing' ? '▶' : '⏸'
    const t = this.trackTitle.get()
    const a = this.trackArtist.get()
    this.trackHeader.set(a ? `${icon} ${t} · ${a}` : `${icon} ${t}`)
    if (changed) {
      this.syncWaveCanvasState(false)
    }
  }

  private setTrackDisplay(
    title: string,
    artist: string,
    status: PlayStatus,
    positionMs: number,
    durationMs: number,
    replaceLines?: LyricLine[],
  ): void {
    this.trackTitle.set(title)
    this.trackArtist.set(artist)
    this.basePositionMs = Math.max(0, positionMs)
    this.baseWallMs = performance.now()
    this.durationMs = Math.max(0, durationMs)
    this.setPlayStatus(status)
    if (replaceLines !== undefined) {
      this.activeLines = replaceLines
      this.currentLineIdx = -2
      this.lastKaraokeCount = -1
    }
    this.refreshDisplayedLyric(true)
  }

  private computeCurrentPositionMs(): number {
    let pos = this.basePositionMs
    if (this.playStatus.get() === 'playing') {
      pos += Math.max(0, performance.now() - this.baseWallMs)
    }
    if (this.durationMs > 0 && pos > this.durationMs) pos = this.durationMs
    return pos
  }

  private updateLocalClock(): void {
    const d = new Date()
    const hh = String(d.getHours()).padStart(2, '0')
    const mm = String(d.getMinutes()).padStart(2, '0')
    this.monClock.set(`${hh}:${mm}`)
  }

  private startTicker(): void {
    if (this.tickTimer) timers.clearInterval(this.tickTimer)
    let tickCount = 0
    this.tickTimer = timers.setInterval(() => {
      if (this.playStatus.get() === 'playing') {
        this.refreshDisplayedLyric(false)
        if (this.settings.rhythmWave) {
          this.syncWaveCanvasState(true)
        }
      }
      tickCount += 1
      if (tickCount % 70 === 0) {
        this.updateLocalClock()
      }
    }, 85)
  }

  private refreshDisplayedLyric(force: boolean): void {
    const posMs = this.computeCurrentPositionMs()
    const dur = this.durationMs
    this.timeText.set(`${formatTimeMs(posMs)} / ${formatTimeMs(dur)}`)
    const pct = dur > 0 ? Math.max(0, Math.min(100, Math.round((posMs / dur) * 100))) : 0
    this.progressValue.set(pct)

    if (this.activeLines.length === 0) return

    const effectiveMs = Math.max(0, posMs + this.settings.offsetMs)
    const idx = findActiveLyricIndex(this.activeLines, effectiveMs)
    const lineChanged = force || idx !== this.currentLineIdx

    const prev = idx > 0 ? this.activeLines[idx - 1] : null
    const cur = idx >= 0 ? this.activeLines[idx] : null
    const next = idx + 1 < this.activeLines.length ? this.activeLines[idx + 1] : null
    const next2 = idx + 2 < this.activeLines.length ? this.activeLines[idx + 2] : null

    if (lineChanged) {
      this.currentLineIdx = idx
      this.lastKaraokeCount = -1

      const showPrev = this.settings.layoutMode === 'triple' || this.settings.layoutMode === 'four'
      const showExtra = this.settings.layoutMode === 'four'
      const curText = cur ? cur.text : `${this.trackTitle.get()} · 准备开唱`

      this.prevLyric.set(showPrev && prev ? prev.text : '')
      this.currentLyric.set(curText)
      this.activeLineFontSize.set(this.fitActiveLineFontSize(curText))
      this.nextLyric.set(next ? next.text : '')
      this.next2Lyric.set(showExtra && next2 ? next2.text : '')

      if (this.settings.layoutMode === 'bilingual') {
        this.hudSubLine.set(cur?.trans || (next ? next.text : ''))
      } else {
        this.hudSubLine.set(next ? next.text : '')
      }
    }

    // Update emerald karaoke sweep prefix/suffix + vocal energy for rhythm wave
    if (!cur) {
      if (lineChanged) {
        this.currentLyricSung.set('')
        this.currentLyricRest.set(`${this.trackTitle.get()} · 准备开唱`)
        this.lastVocalEnergy = 0.25
      }
      return
    }

    const slice = computeKaraokeSlice(cur, next, effectiveMs)
    this.lastVocalEnergy = this.lastVocalEnergy * 0.45 + slice.vocalEnergy * 0.55

    if (!this.settings.karaokeSweep) {
      if (lineChanged) {
        this.currentLyricSung.set('')
        this.currentLyricRest.set(cur.text)
      }
      return
    }

    if (lineChanged || slice.sungCount !== this.lastKaraokeCount) {
      this.lastKaraokeCount = slice.sungCount
      this.currentLyricSung.set(slice.sung)
      this.currentLyricRest.set(slice.rest)
    }
  }

  private resetDefaultHint(): void {
    this.modeBadge.set(this.mode.get() === 'online' ? '在线' : 'PC')
  }

  private flashHint(text: string): void {
    this.modeBadge.set(truncateVisual(text, 12))
    if (this.hintResetTimer) timers.clearTimeout(this.hintResetTimer)
    this.hintResetTimer = timers.setTimeout(() => {
      this.resetDefaultHint()
    }, 1400)
  }
}

export const hudStore = new LyricsHudStore()

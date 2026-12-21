import {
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
import { findActiveLyricIndex, formatTimeMs } from './lrc'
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
  HudViewMode,
  LyricLine,
  MonitorPageMode,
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
  layoutMode: 'five',
  fontScale: 'normal',
  headUpOnly: false,
  invertWheel: false,
  offsetMs: 0,
  headBaselinePitchRad: 0,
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
  readonly nextLyric = state('滚轮切歌 · 单击暂停 · 双击进看板')
  readonly next2Lyric = state('')
  readonly next3Lyric = state('')
  readonly hudSubLine = state('滚轮切歌 · 单击暂停 · 双击进看板')
  readonly hudHint = state('滚轮 切歌 · 单击 暂停 · 双击 看板')
  readonly hudOpacity = state(1.0)

  // Layout & typography reactive states (no conditional UI branches needed!)
  readonly layoutMode = state<HudLayoutMode>('five')
  readonly layoutLabel = state('当前：五行沉浸')
  readonly fontScale = state<FontScaleMode>('normal')
  readonly fontLabel = state('字号：标准')
  readonly mainFontSize = state(20)
  readonly subFontSize = state(15)
  readonly prevFontSize = state(13)
  readonly extraFontSize = state(13)
  readonly prevRowHeight = state(19)
  readonly extraRowHeight = state(18)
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

  // Glasses Dual-Mode & Codex / Antigravity Monitor States
  readonly hudViewMode = state<HudViewMode>('lyrics')
  readonly hudModePillLabel = state('镜片: 歌词')
  readonly monitorPage = state<MonitorPageMode>('overview')

  // Glasses Monitor HUD fields (side-by-side 5h & weekly bars!)
  readonly monHeader = state('Codex & Antigravity 看板')
  readonly monBadge = state('总览')
  readonly monClock = state('--:--')
  readonly monView0Bg = state(0x00d68f)
  readonly monView0Fg = state(0x041a12)
  readonly monView1Bg = state(0x161d26)
  readonly monView1Fg = state(0x8b99a8)
  readonly monView2Bg = state(0x161d26)
  readonly monView2Fg = state(0x8b99a8)
  readonly monView3Bg = state(0x161d26)
  readonly monView3Fg = state(0x8b99a8)
  readonly monBlock1Title = state('Codex · 等待连接电脑')
  readonly monBlock1Right = state('—')
  readonly monBarLeftLabel = state('5h 额度 --')
  readonly monBarLeftPct = state(0)
  readonly monBarRightLabel = state('周 额度 --')
  readonly monBarRightPct = state(0)
  readonly monBlock2Title = state('Antigravity · 等待连接电脑')
  readonly monBlock2Right = state('AGY')
  readonly monBlock2Detail = state('连接后自动每 2 秒推送实时进度与额度')
  readonly monHint = state('滚轮 切总览/Codex/AGY · 单击 回歌词')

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
  readonly agTodayLabel = state('今日累计：--')
  readonly agQuotaNote = state('说明：Antigravity 仅显示实时进度与今日用量')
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
  private glassesHudTabs: TabController | null = null
  private activePhonePage = 0
  private forYouPage = 1
  private activeSpecialMode: 'none' | 'foryou' | 'daily30' = 'none'

  // Live Monitor snapshot cache
  private latestMonitor: Record<string, unknown> | null = null
  private latestMonitorTicker = ''
  private hintFlashing = false

  // IMU Head-Up state
  private sensorSub: SensorSubscription | null = null
  private lastPitchRad = 0
  private headUpVisible = true
  private headDownSinceMs = 0

  private qrImageTask: ImageLoadTask | null = null
  private lastWheelActionMs = 0
  private lastDirectPressMs = 0
  private lastAcceptedPressMs = 0
  private lastModeSwitchMs = 0
  private pendingSinglePressTimer: Timeout | null = null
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
        this.settings = {
          layoutMode: (savedSettings.layoutMode as HudLayoutMode) || 'five',
          fontScale: (savedSettings.fontScale as FontScaleMode) || 'normal',
          headUpOnly: Boolean(savedSettings.headUpOnly),
          invertWheel: Boolean(savedSettings.invertWheel),
          offsetMs: Number(savedSettings.offsetMs || 0),
          headBaselinePitchRad: Number(savedSettings.headBaselinePitchRad || 0),
        }
      }
    } catch {}
    this.applySettingsToStates()
    this.syncMonitorPillColors()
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

  attachGlassesHudTabs(controller: TabController): void {
    this.glassesHudTabs = controller
    controller.select(this.hudViewMode.get() === 'monitor' ? 1 : 0)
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

    if (this.settings.layoutMode === 'five') {
      this.layoutLabel.set('当前：五行沉浸')
      this.mainFontSize.set(isLarge ? 21 : 19)
      this.subFontSize.set(isLarge ? 16 : 14)
      this.prevFontSize.set(isLarge ? 14 : 13)
      this.extraFontSize.set(isLarge ? 14 : 13)
      this.prevRowHeight.set(isLarge ? 20 : 18)
      this.extraRowHeight.set(isLarge ? 19 : 17)
      this.subColor.set(0xb8e6d5)
    } else if (this.settings.layoutMode === 'triple') {
      this.layoutLabel.set('当前：三行滚动')
      this.mainFontSize.set(isLarge ? 23 : 20)
      this.subFontSize.set(isLarge ? 15 : 14)
      this.prevFontSize.set(isLarge ? 14 : 13)
      this.extraFontSize.set(12)
      this.prevRowHeight.set(22)
      this.extraRowHeight.set(0)
      this.subColor.set(0x9fb8b0)
    } else if (this.settings.layoutMode === 'bilingual') {
      this.layoutLabel.set('当前：双语翻译')
      this.mainFontSize.set(isLarge ? 25 : 22)
      this.subFontSize.set(isLarge ? 17 : 15)
      this.prevFontSize.set(13)
      this.extraFontSize.set(12)
      this.prevRowHeight.set(0)
      this.extraRowHeight.set(0)
      this.subColor.set(0x66f2c2)
    } else {
      this.layoutLabel.set('当前：双行极简')
      this.mainFontSize.set(isLarge ? 27 : 24)
      this.subFontSize.set(isLarge ? 17 : 15)
      this.prevFontSize.set(13)
      this.extraFontSize.set(12)
      this.prevRowHeight.set(0)
      this.extraRowHeight.set(0)
      this.subColor.set(0x9fb8b0)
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
    this.syncMonitorPillColors()
    this.updateLocalClock()
    void this.persistSettings()
    this.flashHint(this.layoutLabel.get())
  }

  setFontScale(next: FontScaleMode): void {
    this.settings.fontScale = next
    this.applySettingsToStates()
    this.syncMonitorPillColors()
    this.updateLocalClock()
    void this.persistSettings()
    this.flashHint(this.fontLabel.get())
  }

  toggleInvertWheel(): void {
    this.settings.invertWheel = !this.settings.invertWheel
    this.applySettingsToStates()
    this.syncMonitorPillColors()
    this.updateLocalClock()
    void this.persistSettings()
    this.flashHint(this.wheelDirLabel.get())
  }

  adjustOffset(deltaMs: number): void {
    this.settings.offsetMs = Math.max(-15000, Math.min(15000, this.settings.offsetMs + deltaMs))
    this.applySettingsToStates()
    this.syncMonitorPillColors()
    this.updateLocalClock()
    void this.persistSettings()
    this.flashHint(this.offsetLabel.get())
  }

  resetOffset(): void {
    this.settings.offsetMs = 0
    this.applySettingsToStates()
    this.syncMonitorPillColors()
    this.updateLocalClock()
    void this.persistSettings()
    this.flashHint('歌词偏移已归零')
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
    this.currentLyric.set(`正在缓冲：${track.title}`)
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
      this.currentLyric.set('该曲需登录 QQ 音乐会员/绿钻，滚轮切下一首')
      this.onlineStatusText.set(`无法播放「${track.title}」：请确认账号权限`)
      return
    }

    this.setTrackDisplay(track.title, track.artist, 'playing', 0, track.durationMs, lines)
    if (lines.length === 0) {
      this.currentLyric.set(`${track.title} · 暂无同步歌词`)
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

  private clearPendingSinglePress(): void {
    if (this.pendingSinglePressTimer) {
      timers.clearTimeout(this.pendingSinglePressTimer)
      this.pendingSinglePressTimer = null
    }
  }

  handleDialStep(direction: 'next' | 'prev'): void {
    const now = performance.now()
    if (now - this.lastWheelActionMs < 320) return
    this.lastWheelActionMs = now
    this.clearPendingSinglePress()

    const effective = this.settings.invertWheel
      ? (direction === 'next' ? 'prev' : 'next')
      : direction

    // Wake HUD on dial interaction
    this.hudOpacity.set(1.0)
    this.headUpVisible = true
    this.headDownSinceMs = 0

    if (this.hudViewMode.get() === 'monitor') {
      this.cycleMonitorPage(effective === 'next' ? 1 : -1)
      return
    }

    if (effective === 'next') void this.nextTrack()
    else void this.prevTrack()
  }

  handleDialPress(source: 'key' | 'touch' | 'click' = 'key'): void {
    const now = performance.now()

    // Deduplicate click fallback fired by framework alongside KeyEvent/TouchEvent for the same tap
    if (source === 'click' && now - this.lastDirectPressMs < 150) return
    if (source !== 'click') this.lastDirectPressMs = now

    // Ignore mechanical switch bounce within 95ms
    if (now - this.lastAcceptedPressMs < 95) return
    this.lastAcceptedPressMs = now

    this.hudOpacity.set(1.0)
    this.headUpVisible = true
    this.headDownSinceMs = 0

    // In Monitor mode: single click immediately returns to Lyrics (and suppresses trailing 2nd click of a double-tap)
    if (this.hudViewMode.get() === 'monitor') {
      this.clearPendingSinglePress()
      this.lastModeSwitchMs = now
      this.setHudViewMode('lyrics')
      return
    }

    // Ignore trailing second click right after returning from Monitor -> Lyrics
    if (now - this.lastModeSwitchMs < 450) return

    // In Lyrics mode: double-click (< 380ms) enters Monitor HUD; single-click toggles play/pause
    if (this.pendingSinglePressTimer) {
      this.clearPendingSinglePress()
      this.lastModeSwitchMs = now
      this.recordKeyDebug('DoublePress -> Monitor')
      this.setHudViewMode('monitor')
      return
    }

    this.pendingSinglePressTimer = timers.setTimeout(() => {
      this.pendingSinglePressTimer = null
      void this.togglePlayPause()
    }, 380)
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
          this.currentLyric.set('正在匹配同步歌词...')
          this.hudSubLine.set('')
        }
      }
    } else if (msg.type === 'lyrics') {
      const lines = Array.isArray(msg.lines) ? (msg.lines as LyricLine[]) : []
      this.activeLines = lines
      this.currentLineIdx = -2
      if (lines.length === 0) {
        this.currentLyric.set(`${this.trackTitle.get()} · 暂无同步歌词`)
        this.hudSubLine.set(this.trackArtist.get())
      } else {
        this.refreshDisplayedLyric(true)
      }
    }
  }

  // === Glasses Dual-Mode & Codex / Antigravity Progress & Quota Monitor ===
  setHudViewMode(mode: HudViewMode): void {
    this.hudViewMode.set(mode)
    this.hudModePillLabel.set(mode === 'monitor' ? '镜片: 监控' : '镜片: 歌词')
    this.glassesHudTabs?.select(mode === 'monitor' ? 1 : 0)
    this.syncMonitorPillColors()
    if (mode === 'monitor' && this.pcConnected.get()) {
      this.sendWs({ type: 'request_monitor' })
    }
  }

  toggleHudViewMode(): void {
    this.setHudViewMode(this.hudViewMode.get() === 'monitor' ? 'lyrics' : 'monitor')
  }

  setMonitorPage(page: MonitorPageMode, switchGlasses = true): void {
    this.monitorPage.set(page)
    this.renderMonitorHud()
    if (switchGlasses) this.setHudViewMode('monitor')
    else this.syncMonitorPillColors()
  }

  private syncMonitorPillColors(): void {
    const isMon = this.hudViewMode.get() === 'monitor'
    const page = this.monitorPage.get()
    const onBg = 0x00d68f
    const onFg = 0x041a12
    const offBg = 0x161d26
    const offFg = 0x9aa8b8
    this.monView0Bg.set(isMon && page === 'overview' ? onBg : offBg)
    this.monView0Fg.set(isMon && page === 'overview' ? onFg : offFg)
    this.monView1Bg.set(isMon && page === 'codex' ? onBg : offBg)
    this.monView1Fg.set(isMon && page === 'codex' ? onFg : offFg)
    this.monView2Bg.set(isMon && page === 'agy' ? onBg : offBg)
    this.monView2Fg.set(isMon && page === 'agy' ? onFg : offFg)
    this.monView3Bg.set(!isMon ? onBg : offBg)
    this.monView3Fg.set(!isMon ? onFg : offFg)
  }

  cycleMonitorPage(delta: 1 | -1): void {
    const order: MonitorPageMode[] = ['overview', 'codex', 'agy']
    const idx = order.indexOf(this.monitorPage.get() as MonitorPageMode)
    const next = order[(idx + delta + order.length) % order.length]
    this.monitorPage.set(next)
    this.renderMonitorHud()
    this.syncMonitorPillColors()
  }

  requestMonitorRefresh(): void {
    if (!this.pcConnected.get()) {
      this.codexRunLabel.set('未连接电脑 · 请先在「连电脑」页扫码')
      this.agRunLabel.set('未连接电脑')
      return
    }
    this.sendWs({ type: 'request_monitor' })
  }

  private fmtTok(n: number): string {
    if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`
    if (n >= 1000) return `${(n / 1000).toFixed(1)}K`
    return String(n || 0)
  }

  private applyMonitorSnapshot(snap: Record<string, unknown>): void {
    this.latestMonitor = snap
    this.monClock.set(String(snap.clock || '--:--'))

    const hud = (snap.hud || {}) as Record<string, unknown>
    const ticker = String(hud.ticker || '')
    this.latestMonitorTicker = ticker
    if (!this.hintFlashing && ticker) {
      this.hudHint.set(ticker)
    }

    // Phone Codex states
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
    if (p5) {
      const rem5 = Number(p5.remainingPercent || 0)
      const used5 = Number(p5.usedPercent || 0)
      this.codex5hLabel.set(`5 小时额度（${String(p5.resetInText || '')}后重置）`)
      this.codex5hVal.set(`剩 ${rem5}% / 已用 ${used5}%`)
      this.codex5hPct.set(rem5)
    } else {
      this.codex5hLabel.set('5 小时额度')
      this.codex5hVal.set('暂无数据')
      this.codex5hPct.set(0)
    }
    if (p7) {
      const rem7 = Number(p7.remainingPercent || 0)
      const used7 = Number(p7.usedPercent || 0)
      this.codex7dLabel.set(`7 天额度（${String(p7.resetInText || '')}后重置）`)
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

    // Phone Antigravity states
    const ag = (snap.antigravity || {}) as Record<string, unknown>
    const agRunning = Boolean(ag.running)
    const agCount = Number(ag.runningCount || 0)
    this.agRunLabel.set(
      ag.available
        ? (agRunning ? `▶ 运行中 (${agCount})` : '全部空闲')
        : '未检测到活跃对话',
    )
    this.agTodayLabel.set(
      `今日累计：${Number(ag.todayTurns || 0)} 轮 · 输出 ${this.fmtTok(Number(ag.todayOutputTokens || 0))} tokens`,
    )
    this.agQuotaNote.set(String(ag.quotaNote || '官方未开放本地剩余百分比接口，显示实时进度与今日用量'))
    this.agConversations.set(Array.isArray(ag.conversations) ? (ag.conversations as AgConversationRow[]) : [])

    this.renderMonitorHud()
  }

  private renderMonitorHud(): void {
    const snap = this.latestMonitor
    if (!snap) return

    const page = this.monitorPage.get()
    const hud = (snap.hud || {}) as Record<string, unknown>
    const codex = (snap.codex || {}) as Record<string, unknown>
    const p5 = codex.primary as Record<string, unknown> | null | undefined
    const p7 = codex.secondary as Record<string, unknown> | null | undefined
    const cSessions = Array.isArray(codex.sessions) ? (codex.sessions as CodexSessionRow[]) : []
    const ag = (snap.antigravity || {}) as Record<string, unknown>
    const agConvs = Array.isArray(ag.conversations) ? (ag.conversations as AgConversationRow[]) : []

    if (page === 'overview') {
      this.monHeader.set('Codex & Antigravity 实时看板')
      this.monBadge.set('总览')
      this.monBlock1Title.set(String(hud.codexTitle || 'Codex · 空闲'))
      this.monBlock1Right.set(String(hud.codexRightBadge || '—'))
      this.monBarLeftLabel.set(String(hud.codex5hLabel || '5h 暂无'))
      this.monBarLeftPct.set(Number(hud.codexRemainPct || 0))
      this.monBarRightLabel.set(String(hud.codex7dLabel || '周 暂无'))
      this.monBarRightPct.set(Number(hud.codexWeekRemainPct || 0))
      this.monBlock2Title.set(String(hud.agTitle || 'Antigravity · 空闲'))
      this.monBlock2Right.set(String(hud.agRightBadge || 'AGY'))
      this.monBlock2Detail.set(String(hud.agDetail || ''))
      this.monHint.set('滚轮 切总览/Codex/AGY · 单击 回歌词')
      return
    }

    if (page === 'codex') {
      this.monHeader.set(`Codex 额度 & 会话 (${String(codex.planType || 'local')})`)
      this.monBadge.set('Codex')
      const rem5 = p5 ? Number(p5.remainingPercent || 0) : 0
      const rem7 = p7 ? Number(p7.remainingPercent || 0) : 0
      this.monBlock1Title.set(String(hud.codexTitle || 'Codex 额度详情'))
      this.monBlock1Right.set(String(hud.codexRightBadge || '—'))
      this.monBarLeftLabel.set(p5 ? `5h 剩${rem5}% (${String(p5.resetInText || '')})` : '5h 暂无')
      this.monBarLeftPct.set(rem5)
      this.monBarRightLabel.set(p7 ? `周 剩${rem7}% (${String(p7.resetInText || '')})` : '周 暂无')
      this.monBarRightPct.set(rem7)
      const s0 = cSessions[0]
      const s1 = cSessions[1]
      this.monBlock2Title.set(s0 ? `${s0.running ? '▶ ' : '· '}${s0.title} (${s0.stage})` : '暂无会话记录')
      this.monBlock2Right.set(s0 ? `CTX ${s0.ctxPct}%` : '')
      this.monBlock2Detail.set(
        s1 ? `上一会话：${s1.title} (${s1.stage} · CTX ${s1.ctxPct}%)` : '在电脑使用 Codex 后自动同步最近会话',
      )
      this.monHint.set('滚轮 切 AGY/总览 · 单击 回歌词')
      return
    }

    // page === 'agy'
    this.monHeader.set(`Antigravity 进度 (${Boolean(ag.running) ? '运行中' : '空闲'})`)
    this.monBadge.set('AGY')
    const c0 = agConvs[0]
    const c1 = agConvs[1]
    const ctxPct = c0 ? Math.min(100, Math.round((c0.contextTokens / 1000000) * 100)) : 0
    const turns = Number(ag.todayTurns || 0)
    this.monBlock1Title.set(c0 ? `${c0.running ? '▶ ' : '✓ '}${c0.title}` : '暂无活跃对话')
    this.monBlock1Right.set(c0 ? c0.model : 'AGY')
    this.monBarLeftLabel.set(c0 ? `CTX ${this.fmtTok(c0.contextTokens)} (第${c0.stepIndex}步)` : 'CTX --')
    this.monBarLeftPct.set(ctxPct)
    this.monBarRightLabel.set(`今日 ${turns} 轮 · 出${this.fmtTok(Number(ag.todayOutputTokens || 0))}`)
    this.monBarRightPct.set(Math.min(100, turns))
    this.monBlock2Title.set(c1 ? `最近：${c1.title}` : '无更多对话')
    this.monBlock2Right.set(c1 ? c1.lastTool : '')
    this.monBlock2Detail.set('注：Antigravity 官方未开放本地剩余百分比接口，请在客户端查看')
    this.monHint.set('滚轮 切总览/Codex · 单击 回歌词')
  }

  private applyPcPlayback(st: Record<string, unknown>, replaceLines?: LyricLine[]): void {
    const hasSession = Boolean(st.hasSession)
    const title = String(st.title || '')
    const artist = String(st.artist || '')
    const status = (st.status as PlayStatus) || 'stopped'
    const positionMs = Number(st.positionMs || 0)
    const durationMs = Number(st.durationMs || 0)

    if (!hasSession || !title) {
      this.setTrackDisplay('电脑未播放音乐', '请在电脑打开 QQ 音乐（设置勾选 SMTC）', 'stopped', 0, 0, [])
      return
    }
    this.setTrackDisplay(title, artist, status, positionMs, durationMs, replaceLines)
  }

  // === Timeline Ticker & Display Sync ===
  private setPlayStatus(status: PlayStatus): void {
    this.playStatus.set(status)
    this.playButtonLabel.set(status === 'playing' ? '暂停' : '播放')
    const icon = status === 'playing' ? '▶' : '⏸'
    const t = this.trackTitle.get()
    const a = this.trackArtist.get()
    this.trackHeader.set(a ? `${icon} ${t} · ${a}` : `${icon} ${t}`)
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
      }
      tickCount += 1
      if (tickCount % 50 === 0) {
        this.updateLocalClock()
      }
    }, 120)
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
    if (!force && idx === this.currentLineIdx) return
    this.currentLineIdx = idx

    const prev = idx > 0 ? this.activeLines[idx - 1] : null
    const cur = idx >= 0 ? this.activeLines[idx] : null
    const next = idx + 1 < this.activeLines.length ? this.activeLines[idx + 1] : null
    const next2 = idx + 2 < this.activeLines.length ? this.activeLines[idx + 2] : null
    const next3 = idx + 3 < this.activeLines.length ? this.activeLines[idx + 3] : null

    const showPrev = this.settings.layoutMode === 'triple' || this.settings.layoutMode === 'five'
    const showExtra = this.settings.layoutMode === 'five'

    this.prevLyric.set(showPrev && prev ? prev.text : '')
    this.currentLyric.set(cur ? cur.text : `${this.trackTitle.get()} · 准备开唱`)
    this.nextLyric.set(next ? next.text : '')
    this.next2Lyric.set(showExtra && next2 ? next2.text : '')
    this.next3Lyric.set(showExtra && next3 ? next3.text : '')

    if (this.settings.layoutMode === 'bilingual') {
      this.hudSubLine.set(cur?.trans || (next ? next.text : ''))
    } else {
      this.hudSubLine.set(next ? next.text : '')
    }
  }

  private resetDefaultHint(): void {
    this.hintFlashing = false
    this.hudHint.set(this.latestMonitorTicker || '滚轮 切歌 · 单击 暂停 · 双击 看板')
  }

  private flashHint(text: string): void {
    this.hintFlashing = true
    this.hudHint.set(text)
    if (this.hintResetTimer) timers.clearTimeout(this.hintResetTimer)
    this.hintResetTimer = timers.setTimeout(() => {
      this.resetDefaultHint()
    }, 1800)
  }
}

export const hudStore = new LyricsHudStore()

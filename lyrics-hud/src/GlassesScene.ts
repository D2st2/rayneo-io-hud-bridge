import {
  Column,
  Custom,
  Dimension,
  InputEvent,
  KeyEvent,
  Progress,
  Row,
  Space,
  Text,
  TouchEvent,
  UIScene,
  logger,
  type Size,
  type UI,
} from 'rapp'
import { hudStore } from './store'

const HUD_COLORS = {
  bg: 0x000000, // Pure black = optical see-through transparent in waveguide glasses
  title: 0x9fb8b0,
  badgeBg: 0x102a22,
  badgeText: 0x02e5a0,
  trackBg: 0x1a2622,
  trackFill: 0x02e5a0,
  weekTrackFill: 0x52d6b8,
  ag5hFill: 0x8f7cff,
  ag7dFill: 0xc292ff,
  prevText: 0x5c736b,
  karaokeSung: 0x02e5a0, // QQ Music signature emerald highlight
  next2Text: 0x76948a,
  divider: 0x182b24,
  waveCore: 0x02e5a0,
  waveMid: 0x46e5c8,
  waveEdge: 0x8f7cff,
  waveIdle: 0x253d35,
}

const WAVE_BAR_COUNT = 28
const WAVE_BAR_W = 3
const WAVE_BAR_STEP = 8 // 3px bar + 5px gap => 28*8 - 5 = 219px centered span

function RhythmWaveBar(): UI {
  return Custom({
    bind: hudStore.waveCanvas,
    draw: ({ context, canvas, rect }) => {
      if (!rect) return
      canvas.clear(HUD_COLORS.bg)
      if (!context.enabled) return

      const spanW = WAVE_BAR_COUNT * WAVE_BAR_STEP - (WAVE_BAR_STEP - WAVE_BAR_W)
      const startX = rect.x + Math.round((rect.width - spanW) / 2)
      const midY = rect.y + rect.height / 2
      const maxH = Math.max(4, rect.height - 2)
      const phase = context.phase
      const energy = context.energy
      const playing = context.playing

      for (let i = 0; i < WAVE_BAR_COUNT; i++) {
        const dist = Math.abs(i - (WAVE_BAR_COUNT - 1) / 2) / ((WAVE_BAR_COUNT - 1) / 2)
        const env = Math.exp(-dist * dist * 2.3)

        let h: number
        let color: number
        if (playing) {
          const w1 = Math.sin(phase * 1.15 + i * 0.56)
          const w2 = Math.cos(phase * 1.85 - i * 0.82)
          const w3 = Math.sin(phase * 0.65 + dist * 4.2)
          const raw = 0.24 + 0.76 * Math.max(0, 0.52 + 0.24 * w1 + 0.16 * w2 + 0.12 * w3)
          const scaled = env * raw * (0.58 + 0.42 * energy)
          h = Math.max(2, Math.min(maxH, Math.round(scaled * maxH)))
          color = dist < 0.36 ? HUD_COLORS.waveCore : dist < 0.7 ? HUD_COLORS.waveMid : HUD_COLORS.waveEdge
        } else {
          // Subtle resting dots when paused/stopped
          h = dist < 0.45 ? 2 : 1
          color = HUD_COLORS.waveIdle
        }

        const x = startX + i * WAVE_BAR_STEP
        const y = Math.round(midY - h / 2)
        canvas.drawRect({ color, style: 'fill' }, x, y, WAVE_BAR_W, h)
      }
    },
  }).style({
    width: 508,
    height: hudStore.waveRowHeight,
  })
}

function UnifiedHudView(): UI {
  return Column({ justify: 'between' }, [
    // === Top Bar: Song Title + Mode/Action Badge + Time + Song Progress ===
    Column({}, [
      Row({ align: 'center', justify: 'between' }, [
        Text({ str: hudStore.trackHeader, maxLines: 1 }).style({
          width: 318,
          fontSize: 13,
          textColor: HUD_COLORS.title,
        }),
        Row({ align: 'center' }, [
          Text({ str: hudStore.modeBadge, maxLines: 1, align: 'center' }).style({
            padding: { left: 6, right: 6, top: 1, bottom: 1 },
            fontSize: 10,
            textColor: HUD_COLORS.badgeText,
            backgroundColor: HUD_COLORS.badgeBg,
            borderRadius: 6,
          }),
          Space(8),
          Text({ str: hudStore.timeText, maxLines: 1, align: 'end' }).style({
            fontSize: 11,
            textColor: HUD_COLORS.title,
          }),
        ]),
      ]).style({ width: Dimension.percent(1.0) }),
      Space(3),
      Progress({ value: hudStore.progressValue, min: 0, max: 100 }).style({
        width: Dimension.percent(1.0),
        height: 3,
        trackColor: HUD_COLORS.trackBg,
        fillColor: HUD_COLORS.trackFill,
      }),
    ]).style({ width: Dimension.percent(1.0) }),

    // === Live Music Rhythm Wave Visualizer (28-bar symmetric micro-LED spectrum) ===
    RhythmWaveBar(),

    // === Center 4-Line Lyrics Area with Emerald Karaoke Sweep on Current Line ===
    Column({ align: 'center', justify: 'center' }, [
      Text({ str: hudStore.prevLyric, maxLines: 1, align: 'center' }).style({
        width: Dimension.percent(1.0),
        height: hudStore.prevRowHeight,
        fontSize: hudStore.prevFontSize,
        textColor: HUD_COLORS.prevText,
      }),
      Space(2),
      // Active Karaoke Line: vivid emerald sung prefix + crisp soft-white remaining suffix
      Row({ align: 'center', justify: 'center' }, [
        Text({ str: hudStore.currentLyricSung, maxLines: 1 }).style({
          fontSize: hudStore.activeLineFontSize,
          textColor: HUD_COLORS.karaokeSung,
        }),
        Text({ str: hudStore.currentLyricRest, maxLines: 1 }).style({
          fontSize: hudStore.activeLineFontSize,
          textColor: hudStore.currentLyricRestColor,
        }),
      ]).style({
        width: Dimension.percent(1.0),
        height: 26,
      }),
      Space(2),
      Text({ str: hudStore.hudSubLine, maxLines: 1, align: 'center' }).style({
        width: Dimension.percent(1.0),
        fontSize: hudStore.subFontSize,
        textColor: hudStore.subColor,
      }),
      Space(2),
      Text({ str: hudStore.next2Lyric, maxLines: 1, align: 'center' }).style({
        width: Dimension.percent(1.0),
        height: hudStore.extraRowHeight,
        fontSize: hudStore.extraFontSize,
        textColor: HUD_COLORS.next2Text,
      }),
    ]).style({ width: Dimension.percent(1.0) }),

    // === Bottom 3-Layer Dock: Codex Quota + AGY Quota + Dedicated Full-Width Live Tasks ===
    Column({}, [
      Column({}, []).style({
        width: Dimension.percent(1.0),
        height: 1,
        backgroundColor: HUD_COLORS.divider,
      }),
      Space(3),

      // Layer 1: Codex Pure Quota Row (5h + 7d + Reset) + Right Status/CTX
      Row({ align: 'center', justify: 'between' }, [
        Text({ str: hudStore.hudCodexLine, maxLines: 1 }).style({
          width: 386,
          fontSize: 12,
          textColor: hudStore.hudCodexColor,
        }),
        Text({ str: hudStore.hudCodexRight, maxLines: 1, align: 'end' }).style({
          width: 118,
          fontSize: 12,
          textColor: HUD_COLORS.badgeText,
        }),
      ]).style({ width: Dimension.percent(1.0) }),
      Space(2),
      Row({ align: 'center', justify: 'between' }, [
        Progress({ value: hudStore.codex5hPct, min: 0, max: 100 }).style({
          width: 248,
          height: 3,
          trackColor: HUD_COLORS.trackBg,
          fillColor: HUD_COLORS.trackFill,
        }),
        Progress({ value: hudStore.codex7dPct, min: 0, max: 100 }).style({
          width: 248,
          height: 3,
          trackColor: HUD_COLORS.trackBg,
          fillColor: HUD_COLORS.weekTrackFill,
        }),
      ]).style({ width: Dimension.percent(1.0) }),
      Space(3),

      // Layer 2: Antigravity Pure Quota Row (5h + 7d + Reset) + Running Count + Clock
      Row({ align: 'center', justify: 'between' }, [
        Text({ str: hudStore.hudAgyLine, maxLines: 1 }).style({
          width: 368,
          fontSize: 12,
          textColor: hudStore.hudAgyColor,
        }),
        Row({ align: 'center' }, [
          Text({ str: hudStore.hudAgyRight, maxLines: 1, align: 'end' }).style({
            width: 82,
            fontSize: 12,
            textColor: 0xc8baff,
          }),
          Space(8),
          Text({ str: hudStore.monClock, maxLines: 1, align: 'end' }).style({
            width: 46,
            fontSize: 12,
            textColor: HUD_COLORS.title,
          }),
        ]),
      ]).style({ width: Dimension.percent(1.0) }),
      Space(2),
      Row({ align: 'center', justify: 'between' }, [
        Progress({ value: hudStore.ag5hPct, min: 0, max: 100 }).style({
          width: 248,
          height: 3,
          trackColor: HUD_COLORS.trackBg,
          fillColor: HUD_COLORS.ag5hFill,
        }),
        Progress({ value: hudStore.ag7dPct, min: 0, max: 100 }).style({
          width: 248,
          height: 3,
          trackColor: HUD_COLORS.trackBg,
          fillColor: HUD_COLORS.ag7dFill,
        }),
      ]).style({ width: Dimension.percent(1.0) }),
      Space(4),

      // Layer 3: Dedicated Full-Width Live Agent Tasks Bar
      Row({ align: 'center', justify: 'between' }, [
        Text({ str: hudStore.hudTaskLeft, maxLines: 1 }).style({
          width: hudStore.hudTaskLeftWidth,
          fontSize: 12,
          textColor: hudStore.hudTaskLeftColor,
        }),
        Text({ str: hudStore.hudTaskRight, maxLines: 1, align: 'end' }).style({
          width: hudStore.hudTaskRightWidth,
          fontSize: 12,
          textColor: hudStore.hudTaskRightColor,
        }),
      ]).style({ width: Dimension.percent(1.0) }),
    ]).style({ width: Dimension.percent(1.0) }),
  ]).style({
    width: Dimension.percent(1.0),
    height: Dimension.percent(1.0),
    padding: { left: 16, right: 16, top: 5, bottom: 5 },
    backgroundColor: HUD_COLORS.bg,
  })
}

export class GlassesScene extends UIScene {
  private touchStartX = 0
  private touchStartY = 0
  private touchTracking = false

  protected override onCreate(): void {
    super.onCreate()
  }

  protected override onResize(size: Size): void {
    super.onResize(size)
    void size
  }

  protected override onError(error: Error): void {
    logger.error('GlassesScene error: ' + String(error?.message || error))
  }

  protected override onInputEvent(event: InputEvent): void {
    if (event instanceof KeyEvent) {
      const keyStr = String(event.key ?? '').toLowerCase()
      const code = event.code
      hudStore.recordKeyDebug(`Key code=${code} key=${keyStr || '(empty)'} rep=${String(event.repeat)}`)

      if (event.repeat) return

      if (
        keyStr === 'enter' ||
        keyStr === 'ok' ||
        keyStr === 'select' ||
        keyStr === 'confirm' ||
        keyStr === 'dpad_center' ||
        keyStr === 'mediaplaypause' ||
        keyStr === ' ' ||
        keyStr === 'space'
      ) {
        hudStore.handleDialPress('key')
        return
      }
      if (
        keyStr === 'arrowdown' ||
        keyStr === 'arrowright' ||
        keyStr === 'next' ||
        keyStr === 'down' ||
        keyStr === 'right' ||
        keyStr === 'pagedown' ||
        keyStr === 'mediatracknext'
      ) {
        hudStore.handleDialStep('next')
        return
      }
      if (
        keyStr === 'arrowup' ||
        keyStr === 'arrowleft' ||
        keyStr === 'prev' ||
        keyStr === 'previous' ||
        keyStr === 'up' ||
        keyStr === 'left' ||
        keyStr === 'pageup' ||
        keyStr === 'mediatrackprevious'
      ) {
        hudStore.handleDialStep('prev')
        return
      }

      if (code === 10 || code === 13 || code === 23 || code === 32 || code === 66) {
        hudStore.handleDialPress('key')
        return
      }
      if (code === 9 || code === 18 || code === 22 || code === 39 || code === 40) {
        hudStore.handleDialStep('next')
        return
      }
      if (code === 11 || code === 17 || code === 21 || code === 37 || code === 38) {
        hudStore.handleDialStep('prev')
        return
      }
      if (code === 19) {
        hudStore.handleDialStep('prev')
        return
      }
      if (code === 20) {
        hudStore.handleDialStep('next')
        return
      }
      return
    }

    if (event instanceof TouchEvent) {
      if (event.phase === 'start') {
        this.touchStartX = event.x
        this.touchStartY = event.y
        this.touchTracking = true
      } else if (event.phase === 'end' && this.touchTracking) {
        this.touchTracking = false
        const dx = event.x - this.touchStartX
        const dy = event.y - this.touchStartY
        if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy)) {
          hudStore.recordKeyDebug(`Swipe dx=${Math.round(dx)}`)
          hudStore.handleDialStep(dx > 0 ? 'next' : 'prev')
        } else if (Math.abs(dx) < 16 && Math.abs(dy) < 16) {
          hudStore.recordKeyDebug('Tap')
          hudStore.handleDialPress('touch')
        }
      } else if (event.phase === 'cancel') {
        this.touchTracking = false
      }
    }
  }

  protected override buildContent(): UI {
    this.setFocusWrapEnabled(true)
    return UnifiedHudView()
      .style({
        opacity: hudStore.hudOpacity,
      })
      .onClick(() => {
        hudStore.recordKeyDebug('Click')
        hudStore.handleDialPress('click')
      })
  }
}

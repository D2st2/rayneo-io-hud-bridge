import {
  Column,
  Dimension,
  InputEvent,
  KeyEvent,
  Progress,
  Row,
  Space,
  Tab,
  Text,
  TouchEvent,
  UIScene,
  logger,
  tabController,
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
  prevText: 0x5c736b,
  mainText: 0xffffff,
  subText: 0xa8c9be,
  hintText: 0x678279,
  divider: 0x182621,
}

function LyricsHudView(): UI {
  return Column({ justify: 'between' }, [
    // === Compact Top Bar: Song Title + Mode Badge + Time + Ultra-thin Progress ===
    Column({}, [
      Row({ align: 'center', justify: 'between' }, [
        Text({ str: hudStore.trackHeader, maxLines: 1 }).style({
          width: 345,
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
      Space(4),
      Progress({ value: hudStore.progressValue, min: 0, max: 100 }).style({
        width: Dimension.percent(1.0),
        height: 3,
        trackColor: HUD_COLORS.trackBg,
        fillColor: HUD_COLORS.trackFill,
      }),
    ]).style({ width: Dimension.percent(1.0) }),

    // === Center Multi-Line Lyrics Area (supports 2 / 3 / 5 lines cleanly!) ===
    Column({ align: 'center', justify: 'center' }, [
      Text({ str: hudStore.prevLyric, maxLines: 1, align: 'center' }).style({
        width: Dimension.percent(1.0),
        height: hudStore.prevRowHeight,
        fontSize: hudStore.prevFontSize,
        textColor: HUD_COLORS.prevText,
      }),
      Space(3),
      Text({ str: hudStore.currentLyric, maxLines: 2, align: 'center' }).style({
        width: Dimension.percent(1.0),
        fontSize: hudStore.mainFontSize,
        textColor: HUD_COLORS.mainText,
      }),
      Space(4),
      Text({ str: hudStore.hudSubLine, maxLines: 1, align: 'center' }).style({
        width: Dimension.percent(1.0),
        fontSize: hudStore.subFontSize,
        textColor: hudStore.subColor,
      }),
      Space(3),
      Text({ str: hudStore.next2Lyric, maxLines: 1, align: 'center' }).style({
        width: Dimension.percent(1.0),
        height: hudStore.extraRowHeight,
        fontSize: hudStore.extraFontSize,
        textColor: 0x7c9c90,
      }),
      Space(2),
      Text({ str: hudStore.next3Lyric, maxLines: 1, align: 'center' }).style({
        width: Dimension.percent(1.0),
        height: hudStore.extraRowHeight,
        fontSize: hudStore.extraFontSize,
        textColor: HUD_COLORS.prevText,
      }),
    ]).style({ width: Dimension.percent(1.0) }),

    // === Bottom Live Codex (5h + 7d) & AGY Ticker + Right Corner Clock ===
    Row({ align: 'center', justify: 'between' }, [
      Text({ str: hudStore.hudHint, maxLines: 1 }).style({
        width: 446,
        fontSize: 12,
        textColor: HUD_COLORS.hintText,
      }),
      Text({ str: hudStore.monClock, maxLines: 1, align: 'end' }).style({
        width: 56,
        fontSize: 12,
        textColor: HUD_COLORS.title,
      }),
    ]).style({ width: Dimension.percent(1.0) }),
  ]).style({
    width: Dimension.percent(1.0),
    height: Dimension.percent(1.0),
    padding: { left: 16, right: 16, top: 8, bottom: 6 },
    backgroundColor: HUD_COLORS.bg,
  })
}

function MonitorHudView(): UI {
  return Column({ justify: 'between' }, [
    // === Top Header: Page Title + View Badge + Clock ===
    Row({ align: 'center', justify: 'between' }, [
      Text({ str: hudStore.monHeader, maxLines: 1 }).style({
        width: 345,
        fontSize: 14,
        textColor: HUD_COLORS.badgeText,
      }),
      Row({ align: 'center' }, [
        Text({ str: hudStore.monBadge, maxLines: 1, align: 'center' }).style({
          padding: { left: 6, right: 6, top: 1, bottom: 1 },
          fontSize: 11,
          textColor: HUD_COLORS.badgeText,
          backgroundColor: HUD_COLORS.badgeBg,
          borderRadius: 6,
        }),
        Space(8),
        Text({ str: hudStore.monClock, maxLines: 1, align: 'end' }).style({
          fontSize: 12,
          textColor: HUD_COLORS.title,
        }),
      ]),
    ]).style({ width: Dimension.percent(1.0) }),

    // === Upper Metric Block: Codex Title + Side-by-Side 5h & Weekly Quota Bars ===
    Column({}, [
      Row({ align: 'center', justify: 'between' }, [
        Text({ str: hudStore.monBlock1Title, maxLines: 1 }).style({
          width: 400,
          fontSize: 15,
          textColor: HUD_COLORS.mainText,
        }),
        Text({ str: hudStore.monBlock1Right, maxLines: 1, align: 'end' }).style({
          width: 96,
          fontSize: 13,
          textColor: HUD_COLORS.badgeText,
        }),
      ]).style({ width: Dimension.percent(1.0) }),
      Space(6),
      Row({ align: 'center', justify: 'between' }, [
        Column({}, [
          Text({ str: hudStore.monBarLeftLabel, maxLines: 1 }).style({
            width: 240,
            fontSize: 13,
            textColor: HUD_COLORS.subText,
          }),
          Space(4),
          Progress({ value: hudStore.monBarLeftPct, min: 0, max: 100 }).style({
            width: 240,
            height: 5,
            trackColor: HUD_COLORS.trackBg,
            fillColor: HUD_COLORS.trackFill,
          }),
        ]).style({ width: 240 }),
        Column({}, [
          Text({ str: hudStore.monBarRightLabel, maxLines: 1 }).style({
            width: 240,
            fontSize: 13,
            textColor: HUD_COLORS.subText,
          }),
          Space(4),
          Progress({ value: hudStore.monBarRightPct, min: 0, max: 100 }).style({
            width: 240,
            height: 5,
            trackColor: HUD_COLORS.trackBg,
            fillColor: 0x6ef5c8,
          }),
        ]).style({ width: 240 }),
      ]).style({ width: Dimension.percent(1.0) }),
    ]).style({ width: Dimension.percent(1.0) }),

    // === Lower Metric Block: Antigravity Live Progress ===
    Column({}, [
      Row({ align: 'center', justify: 'between' }, [
        Text({ str: hudStore.monBlock2Title, maxLines: 1 }).style({
          width: 400,
          fontSize: 15,
          textColor: HUD_COLORS.mainText,
        }),
        Text({ str: hudStore.monBlock2Right, maxLines: 1, align: 'end' }).style({
          width: 96,
          fontSize: 13,
          textColor: HUD_COLORS.badgeText,
        }),
      ]).style({ width: Dimension.percent(1.0) }),
      Space(4),
      Text({ str: hudStore.monBlock2Detail, maxLines: 2 }).style({
        width: Dimension.percent(1.0),
        fontSize: 13,
        textColor: HUD_COLORS.subText,
      }),
    ]).style({ width: Dimension.percent(1.0) }),

    // === Bottom Hint + Right Corner Clock ===
    Row({ align: 'center', justify: 'between' }, [
      Text({ str: hudStore.monHint, maxLines: 1 }).style({
        width: 442,
        fontSize: 12,
        textColor: HUD_COLORS.hintText,
      }),
      Text({ str: hudStore.monClock, maxLines: 1, align: 'end' }).style({
        width: 56,
        fontSize: 12,
        textColor: HUD_COLORS.title,
      }),
    ]).style({ width: Dimension.percent(1.0) }),
  ]).style({
    width: Dimension.percent(1.0),
    height: Dimension.percent(1.0),
    padding: { left: 18, right: 18, top: 8, bottom: 8 },
    backgroundColor: HUD_COLORS.bg,
  })
}

export class GlassesScene extends UIScene {
  private readonly hudTabs = tabController({ initialIndex: 0 })
  private touchStartX = 0
  private touchStartY = 0
  private touchTracking = false

  protected override onCreate(): void {
    super.onCreate()
    hudStore.attachGlassesHudTabs(this.hudTabs)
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
    return Column({}, [
      Tab({ controller: this.hudTabs }, [
        LyricsHudView(),
        MonitorHudView(),
      ]).style({
        width: Dimension.percent(1.0),
        height: Dimension.percent(1.0),
      }),
    ])
      .style({
        width: Dimension.percent(1.0),
        height: Dimension.percent(1.0),
        backgroundColor: HUD_COLORS.bg,
        opacity: hudStore.hudOpacity,
      })
      .onClick(() => {
        hudStore.recordKeyDebug('Click')
        hudStore.handleDialPress('click')
      })
  }
}

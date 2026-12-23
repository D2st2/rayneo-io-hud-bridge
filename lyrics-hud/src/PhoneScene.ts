import {
  Card,
  Column,
  Dimension,
  ForEach,
  Image,
  LazyColumn,
  Progress,
  Row,
  Scroll,
  Space,
  Tab,
  Text,
  UIScene,
  logger,
  phoneShell,
  state,
  tabController,
  type Size,
  type State,
  type UI,
} from 'rapp'
import { hudStore } from './store'

const C = {
  bg: 0x080a0e,
  surface: 0x11161d,
  surfaceHi: 0x161d27,
  row: 0x18202b,
  pill: 0x1c2531,
  segBg: 0x0f141b,
  trackBg: 0x222c38,
  accent: 0x00d68f,
  accentSoft: 0x0e2a22,
  accentText: 0x031b12,
  purple: 0x8f7cff,
  purpleSoft: 0x1d1833,
  purpleText: 0xc8baff,
  dangerBg: 0x2e181d,
  dangerText: 0xff7b8a,
  lyricMint: 0xbaf5e0,
  text: 0xf4f7fb,
  sub: 0x8d9bab,
  dim: 0x5c6978,
  vip: 0xf0b84c,
}

function PillAction(
  label: string | State<string>,
  width: number | Dimension,
  height: number,
  bg: number | State<number>,
  fg: number | State<number>,
  onTap: () => void,
  fontSize = 13,
): UI {
  return Text({ str: label, maxLines: 1, align: 'center', gravity: 'center' })
    .style({
      width,
      height,
      fontSize,
      textColor: fg,
      backgroundColor: bg,
      borderRadius: Math.round(height / 2),
    })
    .onClick(onTap)
}

function RectAction(
  label: string | State<string>,
  width: number | Dimension,
  height: number,
  bg: number | State<number>,
  fg: number | State<number>,
  onTap: () => void,
  fontSize = 13,
): UI {
  return Text({ str: label, maxLines: 1, align: 'center', gravity: 'center' })
    .style({
      width,
      height,
      fontSize,
      textColor: fg,
      backgroundColor: bg,
      borderRadius: 11,
    })
    .onClick(onTap)
}

function formatIndex(idx: number): string {
  const n = idx + 1
  return n < 10 ? `0${n}` : String(n)
}

function formatPlaylistMeta(count: number): string {
  return count > 0 ? `${count} 首  ›` : '打开  ›'
}

function MonitorPage(scrollHeight: State<number>): UI {
  return Scroll({ axis: 'vertical' }, [
    Column({}, [
      // === Codex Progress & Quota Card ===
      Card({ padding: 16, backgroundColor: C.surface }, [
        Row({ align: 'center', justify: 'between' }, [
          Text({ str: 'Codex 额度', maxLines: 1 }).style({
            width: 120,
            fontSize: 16,
            textColor: C.text,
          }),
          Row({ align: 'center' }, [
            Text({ str: hudStore.codexRunLabel, maxLines: 1, align: 'end' }).style({
              width: 132,
              fontSize: 12,
              textColor: C.accent,
            }),
            Space(8),
            PillAction('刷新', 52, 26, C.pill, C.text, () => hudStore.requestMonitorRefresh(), 12),
          ]),
        ]).style({ width: Dimension.percent(1.0) }),

        Space(14),
        Row({ align: 'center', justify: 'between' }, [
          Text({ str: hudStore.codex5hLabel, maxLines: 1 }).style({
            width: 190,
            fontSize: 12,
            textColor: C.sub,
          }),
          Text({ str: hudStore.codex5hVal, maxLines: 1, align: 'end' }).style({
            width: 122,
            fontSize: 12,
            textColor: C.text,
          }),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(6),
        Progress({ value: hudStore.codex5hPct, min: 0, max: 100 }).style({
          width: Dimension.percent(1.0),
          height: 6,
          trackColor: C.trackBg,
          fillColor: C.accent,
        }),

        Space(12),
        Row({ align: 'center', justify: 'between' }, [
          Text({ str: hudStore.codex7dLabel, maxLines: 1 }).style({
            width: 190,
            fontSize: 12,
            textColor: C.sub,
          }),
          Text({ str: hudStore.codex7dVal, maxLines: 1, align: 'end' }).style({
            width: 122,
            fontSize: 12,
            textColor: C.text,
          }),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(6),
        Progress({ value: hudStore.codex7dPct, min: 0, max: 100 }).style({
          width: Dimension.percent(1.0),
          height: 6,
          trackColor: C.trackBg,
          fillColor: C.purple,
        }),

        Space(10),
        Text({ str: hudStore.codexCtxText, maxLines: 2 }).style({
          width: Dimension.percent(1.0),
          fontSize: 12,
          textColor: C.sub,
        }),

        Space(10),
        Column({}, [
          ForEach(
            hudStore.codexSessions,
            s => {
              Column({}, [
                Row({ align: 'center', justify: 'between' }, [
                  Text({ str: `${s.running ? '▶ ' : '· '}${s.title}`, maxLines: 1 }).style({
                    width: 210,
                    fontSize: 13,
                    textColor: C.text,
                  }),
                  Text({ str: `${s.stage} · ${s.ctxPct}%`, maxLines: 1, align: 'end' }).style({
                    width: 96,
                    fontSize: 11,
                    textColor: s.running ? C.accent : C.sub,
                  }),
                ]).style({
                  width: Dimension.percent(1.0),
                  padding: { left: 12, right: 12, top: 9, bottom: 9 },
                  backgroundColor: C.row,
                  borderRadius: 10,
                }),
                Space(6),
              ]).style({ width: Dimension.percent(1.0) })
            },
            s => s.id,
          ),
        ]).style({ width: Dimension.percent(1.0) }),
      ]).style({ width: Dimension.percent(1.0), borderRadius: 18 }),

      Space(12),

      // === Antigravity Progress & Quota Card ===
      Card({ padding: 16, backgroundColor: C.surface }, [
        Row({ align: 'center', justify: 'between' }, [
          Text({ str: 'Antigravity 额度', maxLines: 1 }).style({
            width: 170,
            fontSize: 16,
            textColor: C.text,
          }),
          Text({ str: hudStore.agRunLabel, maxLines: 1, align: 'end' }).style({
            width: 130,
            fontSize: 12,
            textColor: C.purpleText,
          }),
        ]).style({ width: Dimension.percent(1.0) }),

        Space(12),
        Row({ align: 'center', justify: 'between' }, [
          Text({ str: hudStore.ag5hLabel, maxLines: 1 }).style({
            width: 190,
            fontSize: 12,
            textColor: C.sub,
          }),
          Text({ str: hudStore.ag5hVal, maxLines: 1, align: 'end' }).style({
            width: 122,
            fontSize: 12,
            textColor: C.text,
          }),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(6),
        Progress({ value: hudStore.ag5hPct, min: 0, max: 100 }).style({
          width: Dimension.percent(1.0),
          height: 6,
          trackColor: C.trackBg,
          fillColor: C.purple,
        }),

        Space(12),
        Row({ align: 'center', justify: 'between' }, [
          Text({ str: hudStore.ag7dLabel, maxLines: 1 }).style({
            width: 190,
            fontSize: 12,
            textColor: C.sub,
          }),
          Text({ str: hudStore.ag7dVal, maxLines: 1, align: 'end' }).style({
            width: 122,
            fontSize: 12,
            textColor: C.text,
          }),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(6),
        Progress({ value: hudStore.ag7dPct, min: 0, max: 100 }).style({
          width: Dimension.percent(1.0),
          height: 6,
          trackColor: C.trackBg,
          fillColor: 0xc292ff,
        }),

        Space(10),
        Text({ str: hudStore.agTodayLabel, maxLines: 1 }).style({
          width: Dimension.percent(1.0),
          fontSize: 12,
          textColor: C.accent,
        }),
        Space(4),
        Text({ str: hudStore.agQuotaNote, maxLines: 2 }).style({
          width: Dimension.percent(1.0),
          fontSize: 11,
          textColor: C.dim,
        }),

        Space(10),
        Column({}, [
          ForEach(
            hudStore.agConversations,
            c => {
              Column({}, [
                Row({ align: 'center', justify: 'between' }, [
                  Text({ str: `${c.running ? '▶ ' : '✓ '}${c.title}`, maxLines: 1 }).style({
                    width: 196,
                    fontSize: 13,
                    textColor: C.text,
                  }),
                  Text({ str: `${c.model} · ${c.lastTool}`, maxLines: 1, align: 'end' }).style({
                    width: 110,
                    fontSize: 11,
                    textColor: c.running ? C.accent : C.sub,
                  }),
                ]).style({
                  width: Dimension.percent(1.0),
                  padding: { left: 12, right: 12, top: 9, bottom: 9 },
                  backgroundColor: C.row,
                  borderRadius: 10,
                }),
                Space(6),
              ]).style({ width: Dimension.percent(1.0) })
            },
            c => c.id,
          ),
        ]).style({ width: Dimension.percent(1.0) }),
      ]).style({ width: Dimension.percent(1.0), borderRadius: 18 }),

      Space(48),
    ]).style({
      width: Dimension.percent(1.0),
      padding: { left: 14, right: 14, top: 6, bottom: 24 },
    }),
  ]).style({ width: Dimension.percent(1.0), height: scrollHeight })
}

function PcBridgePage(scrollHeight: State<number>): UI {
  return Scroll({ axis: 'vertical' }, [
    Column({}, [
      Card({ padding: 16, backgroundColor: C.surface }, [
        Text({ str: 'Windows 电脑桥接', maxLines: 1 }).style({
          width: Dimension.percent(1.0),
          fontSize: 16,
          textColor: C.text,
        }),
        Space(6),
        Text({ str: hudStore.pcStatusText, maxLines: 3 }).style({
          width: Dimension.percent(1.0),
          fontSize: 12,
          textColor: C.sub,
        }),
        Space(14),
        Row({ align: 'center', justify: 'between' }, [
          RectAction('扫码连电脑', 152, 42, C.accent, C.accentText, () => {
            void hudStore.scanAndPairPc()
          }, 14),
          RectAction('粘贴配对码', 152, 42, C.pill, C.text, () => {
            void hudStore.pasteAndPairPc()
          }, 14),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(10),
        Row({ align: 'center', justify: 'between' }, [
          RectAction('重新连接', 152, 38, C.row, C.text, () => {
            void hudStore.reconnectPc()
          }, 13),
          RectAction('断开连接', 152, 38, C.dangerBg, C.dangerText, () => {
            void hudStore.disconnectPc()
          }, 13),
        ]).style({ width: Dimension.percent(1.0) }),
      ]).style({ width: Dimension.percent(1.0), borderRadius: 18 }),

      Space(12),
      Card({ padding: 16, backgroundColor: C.surface }, [
        Row({ align: 'center', justify: 'between' }, [
          Text({ str: '歌词时间轴微调', maxLines: 1 }).style({
            fontSize: 15,
            textColor: C.text,
          }),
          Text({ str: hudStore.offsetLabel, maxLines: 1, align: 'end' }).style({
            fontSize: 13,
            textColor: C.accent,
          }),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(12),
        Row({ align: 'center', justify: 'between' }, [
          RectAction('-0.5s', 98, 38, C.pill, C.text, () => hudStore.adjustOffset(-500), 13),
          RectAction('归零', 98, 38, C.row, C.sub, () => hudStore.resetOffset(), 13),
          RectAction('+0.5s', 98, 38, C.pill, C.text, () => hudStore.adjustOffset(500), 13),
        ]).style({ width: Dimension.percent(1.0) }),
      ]).style({ width: Dimension.percent(1.0), borderRadius: 18 }),

      Space(12),
      Card({ padding: 16, backgroundColor: C.surface }, [
        Text({
          str: '桌面协同与镜腿操作\n· 镜片单页合一：4 行同步歌词 + 底部 Codex 5h/周双条 & AGY 详细状态\n· 镜腿操作：滚轮切歌 · 单击暂停/播放（零冲突系统双击 AI）\n· 电脑播放 QQ 音乐（开启 SMTC），耳机连电脑听歌，镜片实时同步',
          maxLines: 6,
        }).style({
          width: Dimension.percent(1.0),
          fontSize: 12,
          textColor: C.sub,
        }),
      ]).style({ width: Dimension.percent(1.0), borderRadius: 18 }),

      Space(48),
    ]).style({
      width: Dimension.percent(1.0),
      padding: { left: 14, right: 14, top: 6, bottom: 24 },
    }),
  ]).style({ width: Dimension.percent(1.0), height: scrollHeight })
}

function MusicHomeView(scrollHeight: State<number>): UI {
  return Scroll({ axis: 'vertical' }, [
    Column({}, [
      Row({ align: 'center', justify: 'between' }, [
        Text({ str: hudStore.qqAccountText, maxLines: 1 }).style({
          width: 262,
          fontSize: 12,
          textColor: C.sub,
        }),
        PillAction('账号', 58, 28, C.pill, C.text, () => hudStore.openLoginView(), 12),
      ]).style({
        width: Dimension.percent(1.0),
        padding: { left: 2, right: 0, top: 0, bottom: 10 },
      }),

      Row({ align: 'center', justify: 'between' }, [
        Column({ justify: 'between' }, [
          Column({}, [
            Text({ str: 'For You', maxLines: 1 }).style({
              width: Dimension.percent(1.0),
              fontSize: 18,
              textColor: C.text,
            }),
            Space(3),
            Text({ str: '猜你喜欢 · 沉浸刷歌', maxLines: 1 }).style({
              width: Dimension.percent(1.0),
              fontSize: 11,
              textColor: C.purpleText,
            }),
          ]).style({ width: Dimension.percent(1.0) }),
          Text({ str: '▶ 立即播放', maxLines: 1 }).style({
            width: Dimension.percent(1.0),
            fontSize: 12,
            textColor: C.accent,
          }),
        ])
          .style({
            width: 164,
            height: 102,
            padding: 14,
            backgroundColor: C.purpleSoft,
            borderRadius: 16,
          })
          .onClick(() => {
            void hudStore.openForYou(true)
          }),

        Column({ justify: 'between' }, [
          Column({}, [
            Text({ str: 'Daily 30', maxLines: 1 }).style({
              width: Dimension.percent(1.0),
              fontSize: 18,
              textColor: C.text,
            }),
            Space(3),
            Text({ str: '每日 30 首', maxLines: 1 }).style({
              width: Dimension.percent(1.0),
              fontSize: 11,
              textColor: C.lyricMint,
            }),
          ]).style({ width: Dimension.percent(1.0) }),
          Text({ str: '▶ 今日推荐', maxLines: 1 }).style({
            width: Dimension.percent(1.0),
            fontSize: 12,
            textColor: C.accent,
          }),
        ])
          .style({
            width: 164,
            height: 102,
            padding: 14,
            backgroundColor: C.accentSoft,
            borderRadius: 16,
          })
          .onClick(() => {
            void hudStore.openDaily30(false)
          }),
      ]).style({ width: Dimension.percent(1.0) }),

      Space(16),

      Row({ align: 'center', justify: 'between' }, [
        Text({ str: '我的歌单', maxLines: 1 }).style({
          fontSize: 16,
          textColor: C.text,
        }),
        PillAction('刷新', 58, 28, C.pill, C.text, () => {
          void hudStore.refreshQQPlaylists(false)
        }, 12),
      ]).style({ width: Dimension.percent(1.0) }),

      Space(8),

      Column({}, [
        ForEach(
          hudStore.playlists,
          pl => {
            Column({}, [
              Row({ align: 'center', justify: 'between' }, [
                Text({ str: pl.name, maxLines: 1 }).style({
                  width: 236,
                  fontSize: 15,
                  textColor: C.text,
                }),
                Text({
                  str: formatPlaylistMeta(pl.songCount),
                  maxLines: 1,
                  align: 'end',
                }).style({
                  width: 82,
                  fontSize: 13,
                  textColor: C.sub,
                }),
              ])
                .style({
                  width: Dimension.percent(1.0),
                  height: 52,
                  padding: { left: 16, right: 14, top: 12, bottom: 12 },
                  backgroundColor: C.row,
                  borderRadius: 14,
                })
                .onClick(() => {
                  void hudStore.selectPlaylist(pl, true)
                }),
              Space(8),
            ]).style({ width: Dimension.percent(1.0) })
          },
          pl => pl.disstid,
        ),
      ]).style({ width: Dimension.percent(1.0) }),
      Space(48),
    ]).style({
      width: Dimension.percent(1.0),
      padding: { left: 14, right: 14, top: 6, bottom: 24 },
    }),
  ]).style({ width: Dimension.percent(1.0), height: scrollHeight })
}

function MusicTracksView(trackListHeight: State<number>): UI {
  return Column({}, [
    Row({ align: 'center', justify: 'between' }, [
      PillAction('‹ 主页', 70, 30, C.pill, C.text, () => hudStore.openMusicHomeView(), 12),
      Text({ str: hudStore.selectedPlaylistName, maxLines: 1 }).style({
        width: 184,
        fontSize: 15,
        textColor: C.text,
      }),
      PillAction('换一批', 68, 30, C.row, C.sub, () => {
        void hudStore.refreshActiveTrackList()
      }, 12),
    ]).style({
      width: Dimension.percent(1.0),
      padding: { left: 14, right: 14, top: 6, bottom: 6 },
    }),

    Text({ str: hudStore.onlineStatusText, maxLines: 1 }).style({
      width: Dimension.percent(1.0),
      padding: { left: 16, right: 16, top: 0, bottom: 8 },
      fontSize: 12,
      textColor: C.sub,
    }),

    LazyColumn({
      data: hudStore.tracks,
      space: 8,
      estimatedItemSize: 60,
      key: track => `${track.index}_${track.songmid}`,
      item: track => {
        Row({ align: 'center', justify: 'between' }, [
          Text({ str: formatIndex(track.index), maxLines: 1 }).style({
            width: 28,
            fontSize: 12,
            textColor: C.dim,
          }),
          Column({ justify: 'center' }, [
            Text({ str: track.title, maxLines: 1 }).style({
              width: 248,
              fontSize: 15,
              textColor: C.text,
            }),
            Space(2),
            Text({ str: track.artist || '未知歌手', maxLines: 1 }).style({
              width: 248,
              fontSize: 12,
              textColor: C.sub,
            }),
          ]).style({ width: 252 }),
          Text({
            str: track.isVip ? 'VIP' : '›',
            maxLines: 1,
            align: 'end',
          }).style({
            width: 32,
            fontSize: track.isVip ? 11 : 16,
            textColor: track.isVip ? C.vip : C.dim,
          }),
        ])
          .style({
            width: Dimension.percent(1.0),
            height: 60,
            padding: { left: 14, right: 14, top: 8, bottom: 8 },
            backgroundColor: C.row,
            borderRadius: 12,
          })
          .onClick(() => {
            void hudStore.playOnlineTrackAt(track.index)
          })
      },
    }).style({
      width: Dimension.percent(1.0),
      height: trackListHeight,
      padding: { left: 14, right: 14, top: 0, bottom: 16 },
    }),
  ]).style({ width: Dimension.percent(1.0), height: Dimension.percent(1.0) })
}

function MusicLoginView(scrollHeight: State<number>): UI {
  return Scroll({ axis: 'vertical' }, [
    Column({}, [
      Row({ align: 'center', justify: 'between' }, [
        PillAction('‹ 返回歌单', 88, 30, C.pill, C.text, () => hudStore.openMusicHomeView(), 12),
        Text({ str: '账号管理', maxLines: 1, align: 'end' }).style({
          fontSize: 14,
          textColor: C.sub,
        }),
      ]).style({ width: Dimension.percent(1.0) }),

      Space(12),
      Card({ padding: 16, backgroundColor: C.surface }, [
        Text({ str: hudStore.qqAccountText, maxLines: 2 }).style({
          width: Dimension.percent(1.0),
          fontSize: 14,
          textColor: C.text,
        }),
        Space(14),
        Row({ align: 'center', justify: 'between' }, [
          RectAction('QQ 扫码登录', 152, 42, C.accent, C.accentText, () => {
            void hudStore.startQQQrLogin()
          }, 14),
          RectAction('微信扫码登录', 152, 42, C.pill, C.text, () => {
            void hudStore.startWechatQrLogin()
          }, 14),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(10),
        Row({ align: 'center', justify: 'between' }, [
          RectAction('保存二维码', 98, 36, C.row, C.text, () => {
            void hudStore.exportQrImage()
          }, 12),
          RectAction('粘贴 Cookie', 98, 36, C.row, C.sub, () => {
            void hudStore.pasteCookieLogin()
          }, 12),
          RectAction('退出账号', 98, 36, C.dangerBg, C.dangerText, () => {
            void hudStore.logoutQQ()
          }, 12),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(10),
        Text({ str: hudStore.qrStatus, maxLines: 3 }).style({
          width: Dimension.percent(1.0),
          fontSize: 12,
          textColor: C.accent,
        }),
        Space(6),
        Column({ align: 'center' }, [
          hudStore.qrImageRes.get()
            ? Image({ res: hudStore.qrImageRes.get(), fit: 'fit' }).style({
                width: 200,
                height: 200,
              })
            : Space(0),
        ]).style({ width: Dimension.percent(1.0) }),
      ]).style({ width: Dimension.percent(1.0), borderRadius: 18 }),
      Space(48),
    ]).style({
      width: Dimension.percent(1.0),
      padding: { left: 14, right: 14, top: 6, bottom: 24 },
    }),
  ]).style({ width: Dimension.percent(1.0), height: scrollHeight })
}

function SettingsPage(scrollHeight: State<number>): UI {
  return Scroll({ axis: 'vertical' }, [
    Column({}, [
      Card({ padding: 16, backgroundColor: C.surface }, [
        Row({ align: 'center', justify: 'between' }, [
          Text({ str: '眼镜歌词行数', maxLines: 1 }).style({
            fontSize: 15,
            textColor: C.text,
          }),
          Text({ str: hudStore.layoutLabel, maxLines: 1, align: 'end' }).style({
            fontSize: 12,
            textColor: C.accent,
          }),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(12),
        Row({ align: 'center', justify: 'between' }, [
          RectAction('四行', 72, 36, C.accent, C.accentText, () => hudStore.setLayoutMode('four'), 13),
          RectAction('三行', 72, 36, C.pill, C.text, () => hudStore.setLayoutMode('triple'), 13),
          RectAction('双行', 72, 36, C.pill, C.text, () => hudStore.setLayoutMode('dual'), 13),
          RectAction('双语', 72, 36, C.pill, C.text, () => hudStore.setLayoutMode('bilingual'), 13),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(14),
        Row({ align: 'center', justify: 'between' }, [
          Text({ str: '歌词字号', maxLines: 1 }).style({
            fontSize: 14,
            textColor: C.text,
          }),
          Text({ str: hudStore.fontLabel, maxLines: 1, align: 'end' }).style({
            fontSize: 12,
            textColor: C.sub,
          }),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(10),
        Row({ align: 'center', justify: 'between' }, [
          RectAction('标准字号', 152, 36, C.pill, C.text, () => hudStore.setFontScale('normal'), 13),
          RectAction('大号清晰', 152, 36, C.pill, C.text, () => hudStore.setFontScale('large'), 13),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(14),
        Row({ align: 'center', justify: 'between' }, [
          Text({ str: '卡拉 OK 逐字追显', maxLines: 1 }).style({
            fontSize: 14,
            textColor: C.text,
          }),
          Text({ str: hudStore.karaokeLabel, maxLines: 1, align: 'end' }).style({
            fontSize: 12,
            textColor: C.accent,
          }),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(10),
        Row({ align: 'center', justify: 'between' }, [
          RectAction('逐字追显', 152, 36, C.accent, C.accentText, () => hudStore.setKaraokeSweep(true), 13),
          RectAction('经典整行', 152, 36, C.pill, C.text, () => hudStore.setKaraokeSweep(false), 13),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(14),
        Row({ align: 'center', justify: 'between' }, [
          Text({ str: '音乐律动波纹', maxLines: 1 }).style({
            fontSize: 14,
            textColor: C.text,
          }),
          Text({ str: hudStore.waveLabel, maxLines: 1, align: 'end' }).style({
            fontSize: 12,
            textColor: C.accent,
          }),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(10),
        Row({ align: 'center', justify: 'between' }, [
          RectAction('开启波纹', 152, 36, C.accent, C.accentText, () => hudStore.setRhythmWave(true), 13),
          RectAction('关闭波纹', 152, 36, C.pill, C.text, () => hudStore.setRhythmWave(false), 13),
        ]).style({ width: Dimension.percent(1.0) }),
      ]).style({ width: Dimension.percent(1.0), borderRadius: 18 }),

      Space(12),
      Card({ padding: 16, backgroundColor: C.surface }, [
        Text({ str: '抬头显示（IMU 联动）', maxLines: 1 }).style({
          width: Dimension.percent(1.0),
          fontSize: 15,
          textColor: C.text,
        }),
        Space(4),
        Text({ str: hudStore.headPoseText, maxLines: 2 }).style({
          width: Dimension.percent(1.0),
          fontSize: 12,
          textColor: C.accent,
        }),
        Space(12),
        Row({ align: 'center', justify: 'between' }, [
          RectAction('常显（默认）', 152, 38, C.pill, C.text, () => {
            void hudStore.setHeadUpOnly(false)
          }, 13),
          RectAction('仅抬头显示', 152, 38, C.accent, C.accentText, () => {
            void hudStore.setHeadUpOnly(true)
          }, 13),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(10),
        RectAction('校准当前平视角度', Dimension.percent(1.0), 36, C.row, C.sub, () => hudStore.calibrateHeadBaseline(), 13),
      ]).style({ width: Dimension.percent(1.0), borderRadius: 18 }),

      Space(12),
      Card({ padding: 16, backgroundColor: C.surface }, [
        Row({ align: 'center', justify: 'between' }, [
          Text({ str: '眼镜滚轮方向', maxLines: 1 }).style({
            fontSize: 15,
            textColor: C.text,
          }),
          Text({ str: hudStore.wheelDirLabel, maxLines: 1, align: 'end' }).style({
            fontSize: 12,
            textColor: C.sub,
          }),
        ]).style({ width: Dimension.percent(1.0) }),
        Space(10),
        RectAction('反转滚轮方向', Dimension.percent(1.0), 38, C.pill, C.text, () => hudStore.toggleInvertWheel(), 13),
        Space(8),
        Text({ str: hudStore.lastKeyDebug, maxLines: 2 }).style({
          width: Dimension.percent(1.0),
          fontSize: 11,
          textColor: C.dim,
        }),
      ]).style({ width: Dimension.percent(1.0), borderRadius: 18 }),

      Space(48),
    ]).style({
      width: Dimension.percent(1.0),
      padding: { left: 14, right: 14, top: 6, bottom: 24 },
    }),
  ]).style({ width: Dimension.percent(1.0), height: scrollHeight })
}

export class PhoneScene extends UIScene {
  // Flat 6-page Tab: 0=Monitor, 1=PC Bridge, 2=Music Home, 3=Tracks, 4=Login, 5=Settings
  private readonly tabs = tabController({ initialIndex: 0 })
  private readonly tabHeight = state(500)
  private readonly trackListHeight = state(420)

  private readonly tab0Bg = state(C.accent)
  private readonly tab1Bg = state(C.segBg)
  private readonly tab2Bg = state(C.segBg)
  private readonly tab3Bg = state(C.segBg)
  private readonly tab0Fg = state(C.accentText)
  private readonly tab1Fg = state(C.sub)
  private readonly tab2Fg = state(C.sub)
  private readonly tab3Fg = state(C.sub)

  protected override onCreate(): void {
    super.onCreate()
    hudStore.attachMusicViewTabs(this.tabs)
    void phoneShell.setPage('雷鸟 HUD', false).catch(() => {})
  }

  protected override onResize(size: Size): void {
    super.onResize(size)
    // Reserve ~186px for top compact player card + 4-tab switcher so Scroll viewport stays strictly bounded on iOS
    const availTab = Math.max(320, Math.floor(size.height - 190))
    this.tabHeight.set(availTab)
    this.trackListHeight.set(Math.max(240, availTab - 78))
  }

  protected override onError(error: Error): void {
    logger.error('PhoneScene error: ' + String(error?.message || error))
  }

  private switchTopTab(navIndex: 0 | 1 | 2 | 3): void {
    const pageIndex = navIndex === 0 ? 0 : navIndex === 1 ? 1 : navIndex === 2 ? 2 : 5
    hudStore.setActivePhonePage(pageIndex)
    this.tabs.select(pageIndex)
    this.tab0Bg.set(navIndex === 0 ? C.accent : C.segBg)
    this.tab1Bg.set(navIndex === 1 ? C.accent : C.segBg)
    this.tab2Bg.set(navIndex === 2 ? C.accent : C.segBg)
    this.tab3Bg.set(navIndex === 3 ? C.accent : C.segBg)
    this.tab0Fg.set(navIndex === 0 ? C.accentText : C.sub)
    this.tab1Fg.set(navIndex === 1 ? C.accentText : C.sub)
    this.tab2Fg.set(navIndex === 2 ? C.accentText : C.sub)
    this.tab3Fg.set(navIndex === 3 ? C.accentText : C.sub)

    if (navIndex === 1) {
      hudStore.setMode('pc')
    } else if (navIndex === 2) {
      hudStore.setMode('online')
    }
  }

  protected override buildContent(): UI {
    return Column({}, [
      // === Sleek Top Now-Playing + One-Tap Glasses Switch ===
      Column({}, [
        Card({ padding: 14, backgroundColor: C.surfaceHi }, [
          Row({ align: 'center', justify: 'between' }, [
            Column({}, [
              Text({ str: hudStore.trackTitle, maxLines: 1 }).style({
                width: 215,
                fontSize: 16,
                textColor: C.text,
              }),
              Space(3),
              Text({ str: hudStore.currentLyric, maxLines: 1 }).style({
                width: 215,
                fontSize: 12,
                textColor: C.lyricMint,
              }),
            ]).style({ width: 218 }),
            PillAction(
              hudStore.modeBadge,
              84,
              30,
              C.accentSoft,
              C.accent,
              () => hudStore.requestMonitorRefresh(),
              12,
            ),
          ]).style({ width: Dimension.percent(1.0) }),

          Space(10),
          Progress({ value: hudStore.progressValue, min: 0, max: 100 }).style({
            width: Dimension.percent(1.0),
            height: 3,
            trackColor: C.trackBg,
            fillColor: C.accent,
          }),

          Space(12),
          Row({ align: 'center', justify: 'between' }, [
            PillAction('上一首', 96, 36, C.pill, C.text, () => {
              void hudStore.prevTrack()
            }, 13),
            PillAction(hudStore.playButtonLabel, 112, 36, C.accent, C.accentText, () => {
              void hudStore.togglePlayPause()
            }, 14),
            PillAction('下一首', 96, 36, C.pill, C.text, () => {
              void hudStore.nextTrack()
            }, 13),
          ]).style({ width: Dimension.percent(1.0) }),
        ]).style({ width: Dimension.percent(1.0), borderRadius: 18 }),
      ]).style({
        width: Dimension.percent(1.0),
        padding: { left: 14, right: 14, top: 6, bottom: 8 },
      }),

      // === 4-Tab Segmented Switcher ===
      Column({}, [
        Row({ align: 'center', justify: 'between' }, [
          RectAction('进度额度', 80, 34, this.tab0Bg, this.tab0Fg, () => this.switchTopTab(0), 13),
          RectAction('连电脑', 80, 34, this.tab1Bg, this.tab1Fg, () => this.switchTopTab(1), 13),
          RectAction('歌单', 80, 34, this.tab2Bg, this.tab2Fg, () => this.switchTopTab(2), 13),
          RectAction('设置', 80, 34, this.tab3Bg, this.tab3Fg, () => this.switchTopTab(3), 13),
        ]).style({
          width: Dimension.percent(1.0),
          padding: 4,
          backgroundColor: C.segBg,
          borderRadius: 14,
        }),
      ]).style({
        width: Dimension.percent(1.0),
        padding: { left: 14, right: 14, top: 0, bottom: 6 },
      }),

      // === Flat 6-Page Tab Area with Explicit Scroll Height Binding ===
      Tab({ controller: this.tabs }, [
        MonitorPage(this.tabHeight),
        PcBridgePage(this.tabHeight),
        MusicHomeView(this.tabHeight),
        MusicTracksView(this.trackListHeight),
        MusicLoginView(this.tabHeight),
        SettingsPage(this.tabHeight),
      ]).style({
        width: Dimension.percent(1.0),
        height: this.tabHeight,
      }),
    ]).style({
      width: Dimension.percent(1.0),
      height: Dimension.percent(1.0),
      backgroundColor: C.bg,
    })
  }
}

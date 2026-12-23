import 'dart:async';
import 'dart:io';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:tray_manager/tray_manager.dart';
import 'package:window_manager/window_manager.dart';
import 'bridge_manager.dart';
import 'models.dart';

const _bg = Color(0xFF080B0F);
const _card = Color(0xFF11161E);
const _row = Color(0xFF171E28);
const _border = Color(0xFF202B38);
const _accent = Color(0xFF00D68F);
const _accentSoft = Color(0xFF0E2B22);
const _purple = Color(0xFF8F7CFF);
const _purpleSoft = Color(0xFF1D1836);
const _warn = Color(0xFFF0B84C);
const _text = Color(0xFFF3F7FB);
const _sub = Color(0xFF8C9CAC);
const _dim = Color(0xFF5A6876);

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await windowManager.ensureInitialized();

  const windowOptions = WindowOptions(
    size: Size(1020, 700),
    minimumSize: Size(840, 580),
    center: true,
    title: '雷鸟 iO · 歌词与 AI 进度看板',
    backgroundColor: _bg,
    skipTaskbar: false,
  );
  await windowManager.waitUntilReadyToShow(windowOptions, () async {
    await windowManager.setPreventClose(true);
    await windowManager.show();
    await windowManager.focus();
  });

  runApp(const RayNeoDesktopApp());
}

class RayNeoDesktopApp extends StatelessWidget {
  const RayNeoDesktopApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: '雷鸟 iO · 歌词与 AI 进度看板',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        brightness: Brightness.dark,
        useMaterial3: true,
        fontFamily: 'Microsoft YaHei UI',
        scaffoldBackgroundColor: _bg,
        colorScheme: const ColorScheme.dark(
          primary: _accent,
          secondary: _purple,
          surface: _card,
        ),
      ),
      home: const DashboardHome(),
    );
  }
}

class DashboardHome extends StatefulWidget {
  const DashboardHome({super.key});

  @override
  State<DashboardHome> createState() => _DashboardHomeState();
}

class _DashboardHomeState extends State<DashboardHome>
    with WindowListener, TrayListener {
  final BridgeManager _bridge = BridgeManager();
  BridgeStatus _status = const BridgeStatus();
  bool _bridgeOnline = false;
  bool _exiting = false;
  String _copiedHint = '';
  String _lastTooltip = '';
  Timer? _pollTimer;
  Timer? _tickTimer;
  double _wavePhase = 0.0;

  @override
  void initState() {
    super.initState();
    windowManager.addListener(this);
    trayManager.addListener(this);
    _initTrayAndBridge();
  }

  Future<void> _initTrayAndBridge() async {
    await _setupTray();
    await _bridge.ensureStarted();
    await _refreshOnce();

    _pollTimer = Timer.periodic(const Duration(milliseconds: 900), (_) {
      _refreshOnce();
    });
    _tickTimer = Timer.periodic(const Duration(milliseconds: 33), (_) {
      if (mounted && _status.playback.status == 'playing') {
        setState(() {
          _wavePhase = (_wavePhase + 0.16) % (math.pi * 200);
        });
      }
    });
  }

  Future<void> _setupTray() async {
    try {
      await trayManager.setIcon('assets/tray_icon.ico');
      await trayManager.setToolTip('雷鸟 iO · 歌词与 AI 进度看板');
      await trayManager.setContextMenu(
        Menu(
          items: [
            MenuItem(key: 'show', label: '显示主窗口'),
            MenuItem.separator(),
            MenuItem(key: 'toggle', label: '播放 / 暂停音乐'),
            MenuItem(key: 'next', label: '下一首'),
            MenuItem(key: 'prev', label: '上一首'),
            MenuItem.separator(),
            MenuItem(key: 'quit', label: '退出（停止后台桥接）'),
          ],
        ),
      );
    } catch (_) {}
  }

  Future<void> _refreshOnce() async {
    final s = await _bridge.fetchStatus();
    if (!mounted) return;
    if (s == null) {
      if (_bridgeOnline) {
        setState(() => _bridgeOnline = false);
      }
      unawaited(_bridge.ensureStarted());
      return;
    }
    final tip = s.hudTicker.isNotEmpty
        ? '雷鸟 iO · ${s.hudTicker}'
        : '雷鸟 iO · 歌词与 AI 进度看板';
    if (tip != _lastTooltip) {
      _lastTooltip = tip;
      unawaited(trayManager.setToolTip(tip));
    }
    setState(() {
      _bridgeOnline = true;
      _status = s;
    });
  }

  Future<void> _hideToTray() async {
    await windowManager.hide();
  }

  Future<void> _showFromTray() async {
    await windowManager.show();
    await windowManager.focus();
  }

  Future<void> _quitCompletely() async {
    if (_exiting) return;
    _exiting = true;
    _pollTimer?.cancel();
    _tickTimer?.cancel();
    await _bridge.stopIfOwned();
    try {
      await trayManager.destroy();
    } catch (_) {}
    await windowManager.setPreventClose(false);
    await windowManager.destroy();
    exit(0);
  }

  // === WindowListener ===
  @override
  void onWindowClose() async {
    if (_exiting) return;
    await _hideToTray();
  }

  // === TrayListener ===
  @override
  void onTrayIconMouseDown() {
    _showFromTray();
  }

  @override
  void onTrayIconRightMouseDown() {
    trayManager.popUpContextMenu();
  }

  @override
  void onTrayMenuItemClick(MenuItem menuItem) {
    switch (menuItem.key) {
      case 'show':
        _showFromTray();
        break;
      case 'toggle':
        _bridge.sendControl('toggle');
        break;
      case 'next':
        _bridge.sendControl('next');
        break;
      case 'prev':
        _bridge.sendControl('prev');
        break;
      case 'quit':
        _quitCompletely();
        break;
    }
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    _tickTimer?.cancel();
    windowManager.removeListener(this);
    trayManager.removeListener(this);
    super.dispose();
  }

  void _copyPairing() {
    if (_status.pairingPayload.isEmpty) return;
    Clipboard.setData(ClipboardData(text: _status.pairingPayload));
    setState(() => _copiedHint = '已复制配对码');
    Future<void>.delayed(const Duration(seconds: 2), () {
      if (mounted) setState(() => _copiedHint = '');
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Column(
        children: [
          _buildHeaderBar(),
          Expanded(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
              child: LayoutBuilder(
                builder: (context, constraints) {
                  final wide = constraints.maxWidth >= 780;
                  if (!wide) {
                    return Column(
                      children: [
                        _buildCodexCard(),
                        const SizedBox(height: 16),
                        _buildAntigravityCard(),
                        const SizedBox(height: 16),
                        _buildLyricsCard(),
                        const SizedBox(height: 16),
                        _buildPairingCard(),
                      ],
                    );
                  }
                  return Column(
                    children: [
                      IntrinsicHeight(
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Expanded(child: _buildCodexCard()),
                            const SizedBox(width: 16),
                            Expanded(child: _buildAntigravityCard()),
                          ],
                        ),
                      ),
                      const SizedBox(height: 16),
                      IntrinsicHeight(
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Expanded(child: _buildLyricsCard()),
                            const SizedBox(width: 16),
                            Expanded(child: _buildPairingCard()),
                          ],
                        ),
                      ),
                    ],
                  );
                },
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildHeaderBar() {
    final connText = !_bridgeOnline
        ? (_bridge.lastError.isNotEmpty ? _bridge.lastError : '正在启动本地桥接...')
        : '已连眼镜/手机: ${_status.clients} · SMTC: ${_status.smtcReady ? '就绪' : '启动中'}';

    return Container(
      padding: const EdgeInsets.fromLTRB(20, 14, 20, 12),
      child: Row(
        children: [
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              color: _accentSoft,
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: _accent.withValues(alpha: 0.45)),
            ),
            child: const Icon(Icons.visibility_rounded, color: _accent, size: 19),
          ),
          const SizedBox(width: 12),
          const Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '雷鸟 iO · 歌词与 AI 进度看板',
                  style: TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w700,
                    color: _text,
                  ),
                ),
                Text(
                  '点关闭按钮自动最小化到右下角系统托盘，保持眼镜持续同步',
                  style: TextStyle(fontSize: 11.5, color: _dim),
                ),
              ],
            ),
          ),
          _pillBadge(
            connText,
            _bridgeOnline ? _accentSoft : const Color(0xFF2B2212),
            _bridgeOnline ? _accent : _warn,
          ),
          const SizedBox(width: 10),
          _headerAction(
            icon: Icons.minimize_rounded,
            label: '缩到托盘',
            onTap: _hideToTray,
          ),
          const SizedBox(width: 8),
          _headerAction(
            icon: Icons.power_settings_new_rounded,
            label: '退出',
            danger: true,
            onTap: _quitCompletely,
          ),
        ],
      ),
    );
  }

  Widget _headerAction({
    required IconData icon,
    required String label,
    required VoidCallback onTap,
    bool danger = false,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(10),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
        decoration: BoxDecoration(
          color: danger ? const Color(0xFF2B161B) : _row,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(
            color: danger ? const Color(0xFF5A2530) : _border,
          ),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 15, color: danger ? const Color(0xFFFF7A8A) : _sub),
            const SizedBox(width: 5),
            Text(
              label,
              style: TextStyle(
                fontSize: 12,
                color: danger ? const Color(0xFFFF7A8A) : _text,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _panelCard({
    required String title,
    required Widget badge,
    required List<Widget> children,
  }) {
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: _card,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: _border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  title,
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                    color: _accent,
                  ),
                ),
              ),
              badge,
            ],
          ),
          const SizedBox(height: 12),
          ...children,
        ],
      ),
    );
  }

  Widget _pillBadge(String text, Color bg, Color fg) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        text,
        style: TextStyle(fontSize: 12, color: fg, fontWeight: FontWeight.w600),
      ),
    );
  }

  Widget _quotaBar({
    required String label,
    required QuotaWindow? window,
    required Color fillColor,
  }) {
    final rem = window?.remainingPercent ?? 0;
    final used = window?.usedPercent ?? 0;
    final reset = window?.resetInText ?? '';
    final isLow = window != null && rem <= 20;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                reset.isNotEmpty ? '$label（$reset后重置）' : label,
                style: const TextStyle(fontSize: 12.5, color: _sub),
              ),
            ),
            Text(
              window != null ? '剩 $rem%（已用 $used%）' : '暂无数据',
              style: TextStyle(
                fontSize: 12.5,
                fontWeight: FontWeight.w600,
                color: isLow ? _warn : _text,
              ),
            ),
          ],
        ),
        const SizedBox(height: 6),
        ClipRRect(
          borderRadius: BorderRadius.circular(999),
          child: LinearProgressIndicator(
            value: (rem / 100.0).clamp(0.0, 1.0),
            minHeight: 8,
            backgroundColor: const Color(0xFF0A0F15),
            valueColor: AlwaysStoppedAnimation(isLow ? _warn : fillColor),
          ),
        ),
      ],
    );
  }

  Widget _buildCodexCard() {
    final c = _status.codex;
    final badgeText = !c.available
        ? '未检测到'
        : c.running
            ? '运行中 · ${c.stage}'
            : '空闲${c.planType.isNotEmpty ? ' · ${c.planType}' : ''}';

    return _panelCard(
      title: 'Codex 实时进度 & 额度',
      badge: _pillBadge(
        badgeText,
        c.running ? _accentSoft : const Color(0xFF282010),
        c.running ? _accent : _warn,
      ),
      children: [
        _quotaBar(label: '5 小时额度', window: c.primary, fillColor: _accent),
        const SizedBox(height: 12),
        _quotaBar(label: '7 天额度', window: c.secondary, fillColor: _purple),
        const SizedBox(height: 10),
        Text(
          c.activeTitle.isNotEmpty
              ? '当前上下文：${fmtTok(c.ctxUsed)} / ${fmtTok(c.ctxWindow)} (${c.ctxPct}%) · 累计 ${fmtTok(c.totalTokens)}'
              : '等待本地 ~/.codex 会话数据...',
          style: const TextStyle(fontSize: 12, color: _sub),
        ),
        const SizedBox(height: 10),
        Container(
          decoration: BoxDecoration(
            color: const Color(0xFF0B1016),
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: _border),
          ),
          child: c.sessions.isEmpty
              ? const Padding(
                  padding: EdgeInsets.all(12),
                  child: Text('暂无会话记录', style: TextStyle(fontSize: 12, color: _dim)),
                )
              : Column(
                  children: c.sessions.take(4).map((s) {
                    return Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                      decoration: const BoxDecoration(
                        border: Border(bottom: BorderSide(color: Color(0xFF17202A))),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              '${s.running ? '▶ ' : '· '}${s.title}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 12.5, color: _text),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Text(
                            '${s.stage} · CTX ${s.ctxPct}%',
                            style: TextStyle(
                              fontSize: 11.5,
                              color: s.running ? _accent : _sub,
                            ),
                          ),
                        ],
                      ),
                    );
                  }).toList(),
                ),
        ),
      ],
    );
  }

  Widget _buildAntigravityCard() {
    final a = _status.antigravity;
    return _panelCard(
      title: 'Antigravity 实时进度 & 额度',
      badge: _pillBadge(
        a.running ? '运行中 (${a.runningCount})' : '全部空闲',
        a.running ? _accentSoft : _purpleSoft,
        a.running ? _accent : const Color(0xFFC8BAFF),
      ),
      children: [
        _quotaBar(label: 'Gemini 5 小时额度', window: a.primary, fillColor: _accent),
        const SizedBox(height: 12),
        _quotaBar(label: 'Gemini 7 天额度', window: a.secondary, fillColor: _purple),
        const SizedBox(height: 10),
        Row(
          children: [
            Text(
              '今日 ${a.todayTurns} 轮 · 输出 ${fmtTok(a.todayOutputTokens)}',
              style: const TextStyle(fontSize: 12, color: _accent),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                a.quotaNote.isNotEmpty ? a.quotaNote : '安装官方 agy CLI 自动显示额度',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                textAlign: TextAlign.right,
                style: const TextStyle(fontSize: 11.5, color: _dim),
              ),
            ),
          ],
        ),
        const SizedBox(height: 10),
        Container(
          decoration: BoxDecoration(
            color: const Color(0xFF0B1016),
            borderRadius: BorderRadius.circular(10),
            border: Border.all(color: _border),
          ),
          child: a.conversations.isEmpty
              ? const Padding(
                  padding: EdgeInsets.all(12),
                  child: Text('未检测到活跃对话', style: TextStyle(fontSize: 12, color: _dim)),
                )
              : Column(
                  children: a.conversations.take(5).map((c) {
                    return Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                      decoration: const BoxDecoration(
                        border: Border(bottom: BorderSide(color: Color(0xFF17202A))),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              '${c.running ? '▶ ' : '✓ '}${c.title}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 12.5, color: _text),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Text(
                            '${c.model} · 第${c.stepIndex}步 · ${c.lastTool}',
                            style: TextStyle(
                              fontSize: 11.5,
                              color: c.running ? _accent : _sub,
                            ),
                          ),
                        ],
                      ),
                    );
                  }).toList(),
                ),
        ),
      ],
    );
  }

  Widget _buildLyricsCard() {
    final pb = _status.playback;
    final isPlaying = pb.status == 'playing';
    final livePos = pb.livePositionMs();
    final pct = pb.durationMs > 0 ? (livePos / pb.durationMs).clamp(0.0, 1.0) : 0.0;
    final idx = findActiveLyricIndex(_status.lyrics, livePos);
    final prevLine = idx > 0 ? _status.lyrics[idx - 1].text : '';
    final curObj = idx >= 0 && idx < _status.lyrics.length ? _status.lyrics[idx] : null;
    final nextObj = idx >= 0 && idx + 1 < _status.lyrics.length ? _status.lyrics[idx + 1] : null;
    final curLine = curObj?.text ?? '— 等待 QQ 音乐播放 —';
    final nextLine = (curObj != null && curObj.trans.isNotEmpty)
        ? curObj.trans
        : (nextObj?.text ?? '');
    final next2Line =
        idx >= 0 && idx + 2 < _status.lyrics.length ? _status.lyrics[idx + 2].text : '';
    final karaoke = computeKaraokeProgress(curObj, nextObj, livePos);

    return _panelCard(
      title: 'QQ 音乐实时歌词（Windows SMTC）',
      badge: _pillBadge(
        pb.hasSession && pb.title.isNotEmpty
            ? '${fmtMs(livePos)} / ${fmtMs(pb.durationMs)}'
            : '等待播放',
        _row,
        _sub,
      ),
      children: [
        Text(
          pb.hasSession && pb.title.isNotEmpty
              ? '${pb.status == 'playing' ? '▶' : '⏸'} ${pb.title} · ${pb.artist}  (${_status.lyricsSource})'
              : '打开电脑版 QQ 音乐播放歌曲（确保设置已勾选 SMTC）',
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontSize: 13, color: _sub),
        ),
        const SizedBox(height: 8),
        ClipRRect(
          borderRadius: BorderRadius.circular(999),
          child: LinearProgressIndicator(
            value: pct,
            minHeight: 4,
            backgroundColor: const Color(0xFF0A0F15),
            valueColor: const AlwaysStoppedAnimation(_accent),
          ),
        ),
        const SizedBox(height: 12),
        Container(
          width: double.infinity,
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
          decoration: BoxDecoration(
            color: const Color(0xFF070A0E),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: _border),
          ),
          child: Column(
            children: [
              if (prevLine.isNotEmpty)
                Text(
                  prevLine,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12, color: _dim),
                ),
              const SizedBox(height: 4),
              if (curObj != null)
                ShaderMask(
                  blendMode: BlendMode.srcIn,
                  shaderCallback: (bounds) {
                    final p = karaoke.progress.clamp(0.0, 1.0);
                    return LinearGradient(
                      colors: const [
                        Color(0xFF00E59B),
                        Color(0xFF00E59B),
                        Color(0xFFD0DED9),
                        Color(0xFFD0DED9),
                      ],
                      stops: [
                        0.0,
                        p,
                        (p + 0.015).clamp(0.0, 1.0),
                        1.0,
                      ],
                    ).createShader(bounds);
                  },
                  child: Text(
                    curLine,
                    maxLines: 1,
                    textAlign: TextAlign.center,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w700,
                      color: Colors.white,
                    ),
                  ),
                )
              else
                Text(
                  curLine,
                  maxLines: 2,
                  textAlign: TextAlign.center,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w700,
                    color: Colors.white,
                  ),
                ),
              if (nextLine.isNotEmpty) ...[
                const SizedBox(height: 5),
                Text(
                  nextLine,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 13, color: Color(0xFFA8D8C6)),
                ),
              ],
              if (next2Line.isNotEmpty) ...[
                const SizedBox(height: 3),
                Text(
                  next2Line,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12, color: _dim),
                ),
              ],
              const SizedBox(height: 10),
              SizedBox(
                width: double.infinity,
                height: 22,
                child: CustomPaint(
                  painter: _RhythmWavePainter(
                    phase: _wavePhase,
                    energy: karaoke.vocalEnergy,
                    playing: isPlaying,
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        Row(
          children: [
            _musicBtn('⏮ 上一首', false, () => _bridge.sendControl('prev')),
            const SizedBox(width: 10),
            _musicBtn(
              pb.status == 'playing' ? '⏸ 暂停' : '▶ 播放',
              true,
              () => _bridge.sendControl('toggle'),
            ),
            const SizedBox(width: 10),
            _musicBtn('⏭ 下一首', false, () => _bridge.sendControl('next')),
          ],
        ),
      ],
    );
  }

  Widget _musicBtn(String label, bool primary, VoidCallback onTap) {
    return Expanded(
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(10),
        child: Container(
          height: 38,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: primary ? _accent : _row,
            borderRadius: BorderRadius.circular(10),
            border: primary ? null : Border.all(color: _border),
          ),
          child: Text(
            label,
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w600,
              color: primary ? const Color(0xFF042017) : _text,
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildPairingCard() {
    return _panelCard(
      title: '扫码配对雷鸟 iO / iPhone',
      badge: _pillBadge(
        _status.clients > 0 ? '已连接' : '等待扫码',
        _status.clients > 0 ? _accentSoft : _row,
        _status.clients > 0 ? _accent : _sub,
      ),
      children: [
        const Text(
          '手机 rApp 切到「连电脑」→ 点「扫码连电脑」（切 Wi-Fi 后 3 秒内自动换码）：',
          style: TextStyle(fontSize: 12.5, color: _sub),
        ),
        if (_status.availableIps.isNotEmpty) ...[
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 6,
            children: _status.availableIps.map((nic) {
              return InkWell(
                onTap: () async {
                  await _bridge.selectLanIp(nic.address);
                  await _refreshOnce();
                },
                borderRadius: BorderRadius.circular(999),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                  decoration: BoxDecoration(
                    color: nic.selected ? _accentSoft : _row,
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(
                      color: nic.selected ? _accent : _border,
                    ),
                  ),
                  child: Text(
                    '${nic.name} · ${nic.address}',
                    style: TextStyle(
                      fontSize: 11.5,
                      fontWeight: nic.selected ? FontWeight.w700 : FontWeight.w500,
                      color: nic.selected ? _accent : _sub,
                    ),
                  ),
                ),
              );
            }).toList(),
          ),
        ],
        const SizedBox(height: 12),
        Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            Container(
              padding: const EdgeInsets.all(8),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(12),
              ),
              child: _status.pairingPayload.isNotEmpty
                  ? QrImageView(
                      data: _status.pairingPayload,
                      version: QrVersions.auto,
                      size: 148,
                      padding: EdgeInsets.zero,
                    )
                  : const SizedBox(
                      width: 148,
                      height: 148,
                      child: Center(
                        child: CircularProgressIndicator(color: _accent),
                      ),
                    ),
            ),
            const SizedBox(width: 16),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    _status.wssUrl.isNotEmpty ? _status.wssUrl : '等待桥接启动...',
                    style: const TextStyle(
                      fontSize: 12,
                      color: Color(0xFFB6F7E0),
                      fontFamily: 'Consolas',
                    ),
                  ),
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      InkWell(
                        onTap: _copyPairing,
                        borderRadius: BorderRadius.circular(10),
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 14,
                            vertical: 9,
                          ),
                          decoration: BoxDecoration(
                            color: _accent,
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: const Text(
                            '复制配对文本',
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w700,
                              color: Color(0xFF042017),
                            ),
                          ),
                        ),
                      ),
                      InkWell(
                        onTap: () async {
                          await _bridge.refreshNetwork();
                          await _refreshOnce();
                        },
                        borderRadius: BorderRadius.circular(10),
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 12,
                            vertical: 9,
                          ),
                          decoration: BoxDecoration(
                            color: _row,
                            borderRadius: BorderRadius.circular(10),
                            border: Border.all(color: _border),
                          ),
                          child: const Text(
                            '刷新网络',
                            style: TextStyle(
                              fontSize: 12.5,
                              color: _text,
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                  if (_copiedHint.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Text(
                      _copiedHint,
                      style: const TextStyle(fontSize: 12, color: _accent),
                    ),
                  ],
                  const SizedBox(height: 10),
                  Text(
                    _bridge.isOwnedByApp
                        ? '多网卡可点击上方标签瞬切，换 Wi-Fi 自动刷新证书与二维码'
                        : '已接入运行中的桥接服务（支持多网卡瞬切与 Wi-Fi 热更新）',
                    style: const TextStyle(fontSize: 11.5, color: _dim),
                  ),
                ],
              ),
            ),
          ],
        ),
      ],
    );
  }
}

class _RhythmWavePainter extends CustomPainter {
  final double phase;
  final double energy;
  final bool playing;

  const _RhythmWavePainter({
    required this.phase,
    required this.energy,
    required this.playing,
  });

  @override
  void paint(Canvas canvas, Size size) {
    const count = 32;
    const barW = 3.5;
    const gap = 4.5;
    const step = barW + gap;
    final totalW = count * step - gap;
    final startX = (size.width - totalW) / 2;
    final midY = size.height / 2;
    final maxH = math.max(4.0, size.height - 2);

    final paint = Paint()..style = PaintingStyle.fill;

    for (int i = 0; i < count; i++) {
      final dist = (i - (count - 1) / 2).abs() / ((count - 1) / 2);
      final env = math.exp(-dist * dist * 2.35);

      double h;
      if (playing) {
        final w1 = math.sin(phase * 1.15 + i * 0.52);
        final w2 = math.cos(phase * 1.85 - i * 0.78);
        final w3 = math.sin(phase * 0.62 + dist * 4.0);
        final raw = 0.22 + 0.78 * math.max(0.0, 0.52 + 0.24 * w1 + 0.16 * w2 + 0.12 * w3);
        h = (env * raw * (0.55 + 0.45 * energy) * maxH).clamp(2.5, maxH);
        paint.color = Color.lerp(
          const Color(0xFF00E59B),
          const Color(0xFF8F7CFF),
          dist,
        )!;
      } else {
        h = dist < 0.45 ? 3.0 : 2.0;
        paint.color = const Color(0xFF223630);
      }

      final x = startX + i * step;
      final rect = RRect.fromRectAndRadius(
        Rect.fromLTWH(x, midY - h / 2, barW, h),
        const Radius.circular(2),
      );
      canvas.drawRRect(rect, paint);
    }
  }

  @override
  bool shouldRepaint(covariant _RhythmWavePainter old) =>
      old.phase != phase || old.energy != energy || old.playing != playing;
}

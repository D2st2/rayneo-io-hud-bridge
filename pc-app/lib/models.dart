class LyricWord {
  final int startMs;
  final int durMs;
  final String text;

  const LyricWord({
    required this.startMs,
    required this.durMs,
    required this.text,
  });

  factory LyricWord.fromList(List<dynamic> raw) => LyricWord(
        startMs: raw.isNotEmpty && raw[0] is num ? (raw[0] as num).toInt() : 0,
        durMs: raw.length > 1 && raw[1] is num ? (raw[1] as num).toInt() : 100,
        text: raw.length > 2 ? (raw[2] ?? '').toString() : '',
      );
}

class LyricLine {
  final int timeMs;
  final String text;
  final String trans;
  final List<LyricWord> words;

  const LyricLine({
    required this.timeMs,
    required this.text,
    this.trans = '',
    this.words = const [],
  });

  factory LyricLine.fromJson(Map<String, dynamic> j) {
    final rawW = j['w'];
    final parsedWords = rawW is List
        ? rawW
            .whereType<List<dynamic>>()
            .map(LyricWord.fromList)
            .where((w) => w.text.isNotEmpty)
            .toList()
        : const <LyricWord>[];
    return LyricLine(
      timeMs: (j['timeMs'] as num?)?.toInt() ?? 0,
      text: (j['text'] ?? '').toString(),
      trans: (j['trans'] ?? '').toString(),
      words: parsedWords,
    );
  }
}

class PlaybackState {
  final bool hasSession;
  final String appId;
  final String title;
  final String artist;
  final String album;
  final String status;
  final int positionMs;
  final int durationMs;
  final int sampledAtMs;

  const PlaybackState({
    this.hasSession = false,
    this.appId = '',
    this.title = '',
    this.artist = '',
    this.album = '',
    this.status = 'stopped',
    this.positionMs = 0,
    this.durationMs = 0,
    this.sampledAtMs = 0,
  });

  factory PlaybackState.fromJson(Map<String, dynamic>? j) {
    if (j == null) return const PlaybackState();
    return PlaybackState(
      hasSession: j['hasSession'] == true,
      appId: (j['appId'] ?? '').toString(),
      title: (j['title'] ?? '').toString(),
      artist: (j['artist'] ?? '').toString(),
      album: (j['album'] ?? '').toString(),
      status: (j['status'] ?? 'stopped').toString(),
      positionMs: (j['positionMs'] as num?)?.toInt() ?? 0,
      durationMs: (j['durationMs'] as num?)?.toInt() ?? 0,
      sampledAtMs: (j['sampledAtMs'] as num?)?.toInt() ?? 0,
    );
  }

  int livePositionMs() {
    int pos = positionMs;
    if (status == 'playing' && sampledAtMs > 0) {
      final delta = DateTime.now().millisecondsSinceEpoch - sampledAtMs;
      if (delta > 0) pos += delta;
    }
    if (durationMs > 0 && pos > durationMs) pos = durationMs;
    return pos < 0 ? 0 : pos;
  }
}

class QuotaWindow {
  final int usedPercent;
  final int remainingPercent;
  final String resetInText;

  const QuotaWindow({
    required this.usedPercent,
    required this.remainingPercent,
    required this.resetInText,
  });

  factory QuotaWindow.fromJson(Map<String, dynamic> j) => QuotaWindow(
        usedPercent: (j['usedPercent'] as num?)?.toInt() ?? 0,
        remainingPercent: (j['remainingPercent'] as num?)?.toInt() ?? 0,
        resetInText: (j['resetInText'] ?? '').toString(),
      );
}

class CodexSessionItem {
  final String id;
  final String title;
  final bool running;
  final String stage;
  final int ctxPct;

  const CodexSessionItem({
    required this.id,
    required this.title,
    required this.running,
    required this.stage,
    required this.ctxPct,
  });

  factory CodexSessionItem.fromJson(Map<String, dynamic> j) => CodexSessionItem(
        id: (j['id'] ?? '').toString(),
        title: (j['title'] ?? '').toString(),
        running: j['running'] == true,
        stage: (j['stage'] ?? '').toString(),
        ctxPct: (j['ctxPct'] as num?)?.toInt() ?? 0,
      );
}

class CodexMonitor {
  final bool available;
  final bool running;
  final String stage;
  final String planType;
  final QuotaWindow? primary;
  final QuotaWindow? secondary;
  final String activeTitle;
  final int ctxUsed;
  final int ctxWindow;
  final int ctxPct;
  final int totalTokens;
  final List<CodexSessionItem> sessions;

  const CodexMonitor({
    this.available = false,
    this.running = false,
    this.stage = '空闲',
    this.planType = '',
    this.primary,
    this.secondary,
    this.activeTitle = '',
    this.ctxUsed = 0,
    this.ctxWindow = 0,
    this.ctxPct = 0,
    this.totalTokens = 0,
    this.sessions = const [],
  });

  factory CodexMonitor.fromJson(Map<String, dynamic>? j) {
    if (j == null) return const CodexMonitor();
    final act = j['activeSession'] as Map<String, dynamic>?;
    final rawSessions = (j['sessions'] as List?) ?? const [];
    return CodexMonitor(
      available: j['available'] == true,
      running: j['running'] == true,
      stage: (j['stage'] ?? '空闲').toString(),
      planType: (j['planType'] ?? '').toString(),
      primary: j['primary'] is Map<String, dynamic>
          ? QuotaWindow.fromJson(j['primary'] as Map<String, dynamic>)
          : null,
      secondary: j['secondary'] is Map<String, dynamic>
          ? QuotaWindow.fromJson(j['secondary'] as Map<String, dynamic>)
          : null,
      activeTitle: (act?['title'] ?? '').toString(),
      ctxUsed: (act?['ctxUsed'] as num?)?.toInt() ?? 0,
      ctxWindow: (act?['ctxWindow'] as num?)?.toInt() ?? 0,
      ctxPct: (act?['ctxPct'] as num?)?.toInt() ?? 0,
      totalTokens: (act?['totalTokens'] as num?)?.toInt() ?? 0,
      sessions: rawSessions
          .whereType<Map<String, dynamic>>()
          .map(CodexSessionItem.fromJson)
          .toList(),
    );
  }
}

class AgConversationItem {
  final String id;
  final String title;
  final bool running;
  final String model;
  final int stepIndex;
  final String lastTool;
  final int contextTokens;

  const AgConversationItem({
    required this.id,
    required this.title,
    required this.running,
    required this.model,
    required this.stepIndex,
    required this.lastTool,
    required this.contextTokens,
  });

  factory AgConversationItem.fromJson(Map<String, dynamic> j) =>
      AgConversationItem(
        id: (j['id'] ?? '').toString(),
        title: (j['title'] ?? '').toString(),
        running: j['running'] == true,
        model: (j['model'] ?? 'Gemini').toString(),
        stepIndex: (j['stepIndex'] as num?)?.toInt() ?? 0,
        lastTool: (j['lastTool'] ?? '空闲').toString(),
        contextTokens: (j['contextTokens'] as num?)?.toInt() ?? 0,
      );
}

class AntigravityMonitor {
  final bool available;
  final bool quotaAvailable;
  final QuotaWindow? primary;
  final QuotaWindow? secondary;
  final bool running;
  final int runningCount;
  final int todayTurns;
  final int todayOutputTokens;
  final String quotaNote;
  final List<AgConversationItem> conversations;

  const AntigravityMonitor({
    this.available = false,
    this.quotaAvailable = false,
    this.primary,
    this.secondary,
    this.running = false,
    this.runningCount = 0,
    this.todayTurns = 0,
    this.todayOutputTokens = 0,
    this.quotaNote = '',
    this.conversations = const [],
  });

  factory AntigravityMonitor.fromJson(Map<String, dynamic>? j) {
    if (j == null) return const AntigravityMonitor();
    final raw = (j['conversations'] as List?) ?? const [];
    return AntigravityMonitor(
      available: j['available'] == true,
      quotaAvailable: j['quotaAvailable'] == true,
      primary: j['primary'] is Map<String, dynamic>
          ? QuotaWindow.fromJson(j['primary'] as Map<String, dynamic>)
          : null,
      secondary: j['secondary'] is Map<String, dynamic>
          ? QuotaWindow.fromJson(j['secondary'] as Map<String, dynamic>)
          : null,
      running: j['running'] == true,
      runningCount: (j['runningCount'] as num?)?.toInt() ?? 0,
      todayTurns: (j['todayTurns'] as num?)?.toInt() ?? 0,
      todayOutputTokens: (j['todayOutputTokens'] as num?)?.toInt() ?? 0,
      quotaNote: (j['quotaNote'] ?? '').toString(),
      conversations: raw
          .whereType<Map<String, dynamic>>()
          .map(AgConversationItem.fromJson)
          .toList(),
    );
  }
}

class LanInterfaceItem {
  final String name;
  final String address;
  final bool selected;

  const LanInterfaceItem({
    required this.name,
    required this.address,
    this.selected = false,
  });

  factory LanInterfaceItem.fromJson(Map<String, dynamic> j) => LanInterfaceItem(
        name: (j['name'] ?? '').toString(),
        address: (j['address'] ?? '').toString(),
        selected: j['selected'] == true,
      );
}

class BridgeStatus {
  final int clients;
  final bool smtcReady;
  final String hostIp;
  final String wssUrl;
  final String pairingPayload;
  final List<LanInterfaceItem> availableIps;
  final PlaybackState playback;
  final String lyricsSource;
  final List<LyricLine> lyrics;
  final CodexMonitor codex;
  final AntigravityMonitor antigravity;
  final String hudTicker;

  const BridgeStatus({
    this.clients = 0,
    this.smtcReady = false,
    this.hostIp = '',
    this.wssUrl = '',
    this.pairingPayload = '',
    this.availableIps = const [],
    this.playback = const PlaybackState(),
    this.lyricsSource = 'none',
    this.lyrics = const [],
    this.codex = const CodexMonitor(),
    this.antigravity = const AntigravityMonitor(),
    this.hudTicker = '',
  });

  factory BridgeStatus.fromJson(Map<String, dynamic> j) {
    final lrc = j['lyrics'] as Map<String, dynamic>?;
    final rawLines = (lrc?['lines'] as List?) ?? const [];
    final rawIps = (j['availableIps'] as List?) ?? const [];
    final mon = j['monitor'] as Map<String, dynamic>?;
    final hud = mon?['hud'] as Map<String, dynamic>?;
    return BridgeStatus(
      clients: (j['clients'] as num?)?.toInt() ?? 0,
      smtcReady: j['smtcReady'] == true,
      hostIp: (j['hostIp'] ?? '').toString(),
      wssUrl: (j['wssUrl'] ?? '').toString(),
      pairingPayload: (j['pairingPayload'] ?? '').toString(),
      availableIps: rawIps
          .whereType<Map<String, dynamic>>()
          .map(LanInterfaceItem.fromJson)
          .toList(),
      playback: PlaybackState.fromJson(j['state'] as Map<String, dynamic>?),
      lyricsSource: (lrc?['source'] ?? 'none').toString(),
      lyrics: rawLines
          .whereType<Map<String, dynamic>>()
          .map(LyricLine.fromJson)
          .toList(),
      codex: CodexMonitor.fromJson(mon?['codex'] as Map<String, dynamic>?),
      antigravity: AntigravityMonitor.fromJson(
          mon?['antigravity'] as Map<String, dynamic>?),
      hudTicker: (hud?['ticker'] ?? '').toString(),
    );
  }
}

String fmtMs(int ms) {
  final totalSec = (ms / 1000).floor().clamp(0, 359999);
  final m = (totalSec ~/ 60).toString().padLeft(2, '0');
  final s = (totalSec % 60).toString().padLeft(2, '0');
  return '$m:$s';
}

String fmtTok(int n) {
  if (n >= 1000000) return '${(n / 1000000).toStringAsFixed(1)}M';
  if (n >= 1000) return '${(n / 1000).toStringAsFixed(1)}K';
  return '$n';
}

int findActiveLyricIndex(List<LyricLine> lines, int posMs) {
  if (lines.isEmpty) return -1;
  int idx = 0;
  for (int i = 0; i < lines.length; i++) {
    if (lines[i].timeMs <= posMs + 150) {
      idx = i;
    } else {
      break;
    }
  }
  return idx;
}

class KaraokeProgress {
  final double progress; // 0.0 .. 1.0 pixel-smooth sweep fraction
  final double vocalEnergy; // 0.2 .. 1.0 syllable attack pulse

  const KaraokeProgress({required this.progress, required this.vocalEnergy});
}

double _visualUnits(String s) {
  double u = 0;
  for (final r in s.runes) {
    u += r > 127 ? 2.0 : 1.0;
  }
  return u;
}

KaraokeProgress computeKaraokeProgress(
  LyricLine? line,
  LyricLine? nextLine,
  int posMs,
) {
  if (line == null || line.text.isEmpty) {
    return const KaraokeProgress(progress: 0.0, vocalEnergy: 0.2);
  }

  if (line.words.isNotEmpty) {
    double totalUnits = 0;
    double sungUnits = 0;
    double energy = 0.3;

    for (final w in line.words) {
      final units = _visualUnits(w.text);
      totalUnits += units;
      final dur = w.durMs > 40 ? w.durMs : 40;
      if (posMs >= w.startMs + dur) {
        sungUnits += units;
      } else if (posMs > w.startMs) {
        final frac = ((posMs - w.startMs) / dur).clamp(0.0, 1.0);
        sungUnits += units * frac;
        energy = (0.55 + 0.45 * (1.0 - frac * 0.7)).clamp(0.25, 1.0);
      }
    }

    final p = totalUnits > 0 ? (sungUnits / totalUnits).clamp(0.0, 1.0) : 0.0;
    return KaraokeProgress(
      progress: p,
      vocalEnergy: p >= 0.99 ? 0.28 : energy,
    );
  }

  final start = line.timeMs;
  final rawSpan = (nextLine != null && nextLine.timeMs > start + 250)
      ? (nextLine.timeMs - start).clamp(600, 9000)
      : 4200;
  final singDur = (rawSpan * 0.88).clamp(600, 9000);
  final elapsed = posMs - start;
  if (elapsed <= 0) {
    return const KaraokeProgress(progress: 0.0, vocalEnergy: 0.28);
  }
  final p = (elapsed / singDur).clamp(0.0, 1.0);
  return KaraokeProgress(
    progress: p,
    vocalEnergy: p >= 0.99 ? 0.28 : 0.68,
  );
}

import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;
import 'models.dart';

class BridgeManager {
  static const String baseUrl = 'http://127.0.0.1:17921';
  Process? _ownedProcess;
  bool _starting = false;
  String lastError = '';
  String resolvedBridgeDir = '';

  bool get isOwnedByApp => _ownedProcess != null;

  String? _findBridgeDir() {
    final candidates = <String>[];
    final exeDir = File(Platform.resolvedExecutable).parent;
    Directory cur = exeDir;
    for (int i = 0; i < 7; i++) {
      candidates.add('${cur.path}${Platform.pathSeparator}pc-bridge');
      if (cur.parent.path == cur.path) break;
      cur = cur.parent;
    }
    candidates.add('${Directory.current.path}${Platform.pathSeparator}pc-bridge');
    candidates.add('${Directory.current.parent.path}${Platform.pathSeparator}pc-bridge');

    for (final dir in candidates) {
      final server = File('$dir${Platform.pathSeparator}server.mjs');
      if (server.existsSync()) return dir;
    }
    return null;
  }

  String _findNodeExecutable() {
    final exeDir = File(Platform.resolvedExecutable).parent.path;
    final candidates = [
      '$exeDir${Platform.pathSeparator}runtime${Platform.pathSeparator}node.exe',
      '$exeDir${Platform.pathSeparator}node.exe',
      r'C:\Program Files\nodejs\node.exe',
    ];
    for (final p in candidates) {
      if (File(p).existsSync()) return p;
    }
    return 'node';
  }

  Future<bool> isReachable() async {
    try {
      final res = await http
          .get(Uri.parse('$baseUrl/api/status'))
          .timeout(const Duration(milliseconds: 900));
      return res.statusCode == 200;
    } catch (_) {
      return false;
    }
  }

  Future<void> ensureStarted() async {
    if (await isReachable()) {
      lastError = '';
      return;
    }
    if (_starting) return;
    _starting = true;
    try {
      final dir = _findBridgeDir();
      if (dir == null) {
        lastError = '未找到 pc-bridge/server.mjs，请确认工程目录完整';
        return;
      }
      resolvedBridgeDir = dir;
      final nodeExe = _findNodeExecutable();
      final env = Map<String, String>.from(Platform.environment);
      env['NO_OPEN'] = '1';

      _ownedProcess = await Process.start(
        nodeExe,
        const ['server.mjs'],
        workingDirectory: dir,
        environment: env,
        runInShell: false,
      );
      _ownedProcess!.stdout.drain<void>();
      _ownedProcess!.stderr.drain<void>();
      _ownedProcess!.exitCode.then((_) {
        _ownedProcess = null;
      });

      for (int i = 0; i < 20; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 250));
        if (await isReachable()) {
          lastError = '';
          return;
        }
      }
      lastError = '桥接服务启动超时，请检查 Node.js 或端口 17920/17921';
    } catch (e) {
      lastError = '启动桥接失败: $e';
    } finally {
      _starting = false;
    }
  }

  Future<BridgeStatus?> fetchStatus() async {
    try {
      final res = await http
          .get(Uri.parse('$baseUrl/api/status'))
          .timeout(const Duration(milliseconds: 1400));
      if (res.statusCode != 200) return null;
      final map = jsonDecode(utf8.decode(res.bodyBytes)) as Map<String, dynamic>;
      lastError = '';
      return BridgeStatus.fromJson(map);
    } catch (_) {
      return null;
    }
  }

  Future<void> sendControl(String action) async {
    try {
      await http
          .post(
            Uri.parse('$baseUrl/api/control'),
            headers: const {'content-type': 'application/json'},
            body: jsonEncode({'action': action}),
          )
          .timeout(const Duration(milliseconds: 1200));
    } catch (_) {}
  }

  Future<void> selectLanIp(String ip) async {
    try {
      await http
          .post(
            Uri.parse('$baseUrl/api/select-ip'),
            headers: const {'content-type': 'application/json'},
            body: jsonEncode({'ip': ip}),
          )
          .timeout(const Duration(milliseconds: 2500));
    } catch (_) {}
  }

  Future<void> refreshNetwork() async {
    try {
      await http
          .post(Uri.parse('$baseUrl/api/refresh-network'))
          .timeout(const Duration(milliseconds: 2500));
    } catch (_) {}
  }

  Future<void> stopIfOwned() async {
    final p = _ownedProcess;
    _ownedProcess = null;
    if (p == null) return;
    try {
      // Kill node + child powershell smtc-worker tree cleanly on Windows
      await Process.run(
        'taskkill',
        ['/PID', '${p.pid}', '/T', '/F'],
        runInShell: false,
      );
    } catch (_) {
      try {
        p.kill();
      } catch (_) {}
    }
  }
}

# RayNeo iO HUD Bridge（雷鸟 iO 官方 rApp + Windows 托盘看板）

不刷第三方固件、完全基于官方 **RayNeo Park rApp SDK** 的雷鸟 iO 抬头显示套件，配合 Windows 原生 **Flutter 桌面托盘客户端** 与本地 **Node.js 桥接服务**，在眼镜镜片上实时显示：

- **QQ 音乐五行同步歌词**：通过 Windows 系统媒体控制（SMTC）零侵入读取当前播放歌曲与进度，多源匹配 LRC 歌词（QQ 音乐桌面端接口 / LRCLIB / 网易云兜底），电脑连耳机正常听歌，镜腿旋钮支持切歌与暂停/播放。
- **Codex 实时进度与双窗口额度**：直接读取本机 `~/.codex/sessions/` 最新会话尾帧（零 API 消耗），同时展示 **5 小时窗口**与 **7 天周额度**剩余百分比、重置倒计时与上下文占比。
- **Antigravity 实时进度与今日用量**：读取本机已公开的对话状态与本地会话摘要（`conversation_summaries.db` / `annotations` / `transcript.jsonl`），展示当前任务中文标题、模型、步数、状态与今日累计轮数 / 输出 token。
- **Windows 原生托盘客户端（绿色免安装）**：Flutter 桌面端自动拉起并托管 `pc-bridge`，内置扫码配对二维码与实时看板，点击右上角 `×` 自动最小化到右下角系统托盘。

---

## 快速上手（绿色免安装版）

直接从右侧 **[Releases](https://github.com/D2st2/rayneo-io-hud-bridge/releases)** 下载对应版本的两个文件（无需在电脑上安装 Node.js 或 Flutter）：

1. **电脑端**：下载并解压 `RayNeo-HUD-Portable-v0.3.3.zip`（内置独立 `node.exe` 运行时与 VC++ 依赖库），双击 `rayneo_hud_desktop.exe` 运行。首次启动允许防火墙的局域网访问即可。
2. **手机 / 眼镜端**：将包内附带（或 Release 中单独提供）的 `lyrics-hud.rpk` 传到手机，在 **RayNeo Park App → 开发者工具（DevTool）→ 导入 RPK** 安装并打开。
3. **局域网扫码配对**：确保手机和电脑处于同一 Wi-Fi / 热点，在手机端切到 **「连电脑」**，扫描电脑端主界面显示的配对二维码即可自动连接（连一次自动记住，后续打开自动重连）。
4. **QQ 音乐设置**：打开电脑版 QQ 音乐播放歌曲（若未识别，请在 QQ 音乐设置中确认已开启系统媒体控制 / SMTC 支持）。

## 眼镜镜腿手势操作

- **在歌词页**：
  - **滚轮 / 左右滑**：切歌（上一首 / 下一首）
  - **单击镜腿**：暂停 / 继续播放
  - **双击镜腿**：切入进度额度看板（总览 / Codex / AGY）
- **在看板页（总览 / Codex / AGY）**：
  - **滚轮 / 左右滑**：在 **总览 ↔ Codex ↔ AGY** 三个视图间循环切换
  - **单击镜腿**：立即返回歌词页

---

## 仓库结构

```text
.
├── lyrics-hud/                 # 雷鸟 iO 官方 rApp (TypeScript + @rayneo/rapp-pack)
│   ├── manifest.json           # 应用包名、双端场景与网络白名单声明
│   └── src/
│       ├── GlassesScene.ts     # 镜片端 5 行歌词 HUD + 进度额度看板 + 旋钮交互
│       ├── PhoneScene.ts       # 手机端控制页（进度额度 / 扫码连电脑 / 歌单 / 显示设置）
│       ├── store.ts            # 双端状态同步与 WSS 重连状态机
│       ├── lrc.ts              # LRC / 双语歌词解析与二分查找
│       └── qqOnline.ts         # QQ 音乐扫码 / 在线歌单与歌词辅助模块
├── pc-bridge/                  # Windows 本地桥接服务 (Node.js ESM + PowerShell SMTC)
│   ├── server.mjs              # 本地 HTTP (17921) + 局域网自签 WSS (17920) 服务
│   ├── smtc-worker.ps1         # Windows SMTC 实时播放信息与切歌控制子进程
│   ├── monitor.mjs             # Codex (5h/7d) & Antigravity 本地状态采集器
│   ├── lyrics.mjs              # 多源 LRC 歌词抓取与本地缓存
│   └── certs.mjs               # 首次启动自动生成本机局域网自签 TLS 证书（不入库）
├── pc-app/                     # Windows 原生桌面托盘客户端 (Flutter Windows)
│   └── lib/
│       ├── main.dart           # 原生深色仪表盘、配对二维码、窗口关闭隐藏至托盘
│       ├── bridge_manager.dart # 自动探测并托管 pc-bridge 与内置 node.exe 生命周期
│       └── models.dart         # Bridge 状态数据模型
└── RAYNEO_OFFICIAL_FEEDBACK.md # 向雷鸟官方反馈的开放能力建议清单
```

---

## 从源码构建

### 1. 构建雷鸟 rApp（`lyrics-hud`）

需要 Node.js 20+ 与官方 `@rayneo/rapp-pack`：

```powershell
cd lyrics-hud
npm install
npx rapp lint
npx rapp build
# 生成产物：lyrics-hud/build/lyrics-hud.rpk
```

### 2. 运行或调试本地桥接（`pc-bridge`）

需要 Node.js 22+（支持 `node:sqlite` 读取本地 Antigravity 会话中文标题，推荐使用 Node.js 24）：

```powershell
cd pc-bridge
npm install
npm start
# 本地调试看板：http://127.0.0.1:17921
```

### 3. 构建 Windows Flutter 桌面端（`pc-app`）

需要 Flutter 3.32+ 与 Visual Studio 2022（Windows C++ 桌面开发工具链）：

```powershell
cd pc-app
flutter pub get
flutter analyze
flutter test
flutter build windows --release
# 生成产物：pc-app/build/windows/x64/runner/Release/rayneo_hud_desktop.exe
```

---

## 已知平台边界说明

- **眼镜电量显示**：当前官方 `@rayneo/rapp-pack@1.0.0` SDK 尚未提供读取眼镜剩余电量的只读接口，因此镜片端右下角当前展示实时系统时钟，相关诉求已记录在 [RAYNEO_OFFICIAL_FEEDBACK.md](./RAYNEO_OFFICIAL_FEEDBACK.md)。
- **Antigravity 剩余额度百分比**：Antigravity 官方暂未向本地暴露剩余配额百分比接口，本工具坚持不臆造/不逆向，真实展示正在进行的任务标题、步骤、模型及今日累计调用统计。
- **隐私与安全**：`pc-bridge/cache/`（包含自动生成的局域网 TLS 证书私钥、歌词缓存及可选登录态）已在 `.gitignore` 中严格排除，所有数据仅保存在运行本工具的个人电脑本地。

## License

[MIT](./LICENSE)

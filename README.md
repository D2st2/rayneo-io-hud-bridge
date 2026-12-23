# RayNeo iO HUD Bridge（雷鸟 iO 官方 rApp + Windows 托盘看板）

不刷第三方固件、完全基于官方 **RayNeo Park rApp SDK** 的雷鸟 iO 抬头显示套件，配合 Windows 原生 **Flutter 桌面托盘客户端** 与本地 **Node.js 桥接服务**，在眼镜镜片上实时显示：

- **单页合一 4 行卡拉 OK 逐字追显 + 律动波纹 + 双引擎额度 HUD**：镜片仅保留一个精简主页面，融合 **QQ 音乐原版行时间轴 + 网易云 YRC 逐字节奏零偏移对齐**，当前句以翡翠绿实时逐字追显，上方配有 28 柱居中对称音乐律动波纹（同步人声音节起伏与暂停状态），镜腿滚轮切歌、单击暂停/播放（零冲突雷鸟系统双击唤醒 AI）。
- **Codex 实时进度与双窗口额度**：直接读取本机 `~/.codex/sessions/` 最新会话尾帧（零 API 消耗），镜片底部实时展示 **5 小时窗口**与 **7 天周额度**剩余百分比、重置倒计时、上下文占比与双进度条。
- **Antigravity 实时进度与官方真实剩余额度**：通过官方 Antigravity CLI（`agy usage --json`，60 秒后台节流缓存）读取 **Gemini 5 小时 / 7 天真实剩余百分比、重置倒计时**及 Claude/GPT 3P 额度，同时结合本地会话摘要（`conversation_summaries.db` / `annotations` / `transcript.jsonl`）展示中文任务标题、步数与今日用量。
- **Windows 原生托盘客户端（绿色免安装）**：Flutter 桌面端自动拉起并托管 `pc-bridge`，内置扫码配对二维码与双引擎额度看板，点击右上角 `×` 自动最小化到右下角系统托盘。

---

## 快速上手（绿色免安装版）

直接从右侧 **[Releases](https://github.com/D2st2/rayneo-io-hud-bridge/releases)** 下载对应版本的两个文件（无需在电脑上安装 Node.js 或 Flutter）：

1. **电脑端**：下载并解压 `RayNeo-HUD-Portable-v0.5.0.zip`（内置独立 `node.exe` 运行时与 VC++ 依赖库），双击 `rayneo_hud_desktop.exe` 运行。首次启动允许防火墙的局域网访问即可。
2. **手机 / 眼镜端**：将包内附带（或 Release 中单独提供）的 `lyrics-hud.rpk` 传到手机，在 **RayNeo Park App → 开发者工具（DevTool）→ 导入 RPK** 安装并打开。
3. **局域网扫码配对**：确保手机和电脑处于同一 Wi-Fi / 热点，在手机端切到 **「连电脑」**，扫描电脑端主界面显示的配对二维码即可自动连接（连一次自动记住，后续打开自动重连）。切换 Wi-Fi 后电脑端会在 **3 秒内自动热更新证书与二维码**；多网卡电脑也可直接点击二维码上方的网卡标签一键切换。
   > **随身 Wi-Fi 排障提示**：若手机和电脑连在同一随身 Wi-Fi 却扫码超时，请登录随身 Wi-Fi 管理后台关闭 **「AP 隔离 / 客户端隔离」**，并确保手机代理软件未劫持局域网段。
4. **QQ 音乐设置**：打开电脑版 QQ 音乐播放歌曲（若未识别，请在 QQ 音乐设置中确认已开启系统媒体控制 / SMTC 支持）。
5. **可选（开启 Antigravity 真实 5h / 周剩余百分比）**：在电脑 PowerShell 安装官方 `agy` CLI（`irm https://antigravity.google/cli/install.ps1 | iex`）并登录一次，桥接服务会自动每 60 秒调用官方 `agy usage --json` 同步真实额度。

## 眼镜镜腿操作

- **滚轮 / 左右滑**：切歌（上一首 / 下一首）
- **单击镜腿**：暂停 / 继续播放
- 镜片采用单页合一设计，无需切页，彻底避免与雷鸟 iO 系统双击唤醒自带 AI 冲突。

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
- **Antigravity 剩余额度百分比**：通过调用官方 Antigravity CLI（`agy usage --json`）获取真实 5h / 周剩余额度；若本机未安装 `agy` CLI，则自动优雅降级为仅展示实时任务进度与今日调用统计。
- **隐私与安全**：`pc-bridge/cache/`（包含自动生成的局域网 TLS 证书私钥、歌词缓存及可选登录态）已在 `.gitignore` 中严格排除，所有数据仅保存在运行本工具的个人电脑本地。

## License

[MIT](./LICENSE)

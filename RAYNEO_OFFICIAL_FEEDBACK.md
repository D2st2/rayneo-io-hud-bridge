# 雷鸟 iO / RayNeo Park rApp SDK 开发者体验与能力开放建议

- **应用场景**：智能眼镜音乐歌词抬头显示 HUD（`com.tzu.lyricshud`）
- **实测环境**：iPhone（iOS） + 雷鸟 iO 真机 + `@rayneo/rapp-pack@1.0.0`（API Level 29）
- **反馈目的**：我们在真机上已跑通 rApp 独立在线播放 QQ 音乐 + 540×220 光学透明歌词 HUD + 右镜腿滚轮切歌，但在实际日常听歌场景中，以下 **4 项宿主/SDK 底层能力缺失** 直接制约了音乐类 / 随身伴侣类 rApp 的核心体验，恳请官方团队评估开放：

---

## 1. 【最高优先级】`audioPlayback` 支持系统音频路由（蓝牙耳机 / AirPods / 眼镜音频），解除强制手机扬声器锁定

### 现状与真机实测现象
- 根据当前官方文档（`API_REFERENCE.md` — `audioPlayback`）：“*当前 Host 提供手机扬声器，未接入眼镜输出……路由丢失或音频被系统中断时终止请求，不自动恢复或转移到耳机*”。
- 在 iPhone 真机连接蓝牙耳机播放时，调用 `audioPlayback.playFile({ targets: ['phone'], ... })` 会**强制走 iPhone 内置扬声器外放**；即使下拉 iOS 控制中心手动点击隔空播放/蓝牙耳机也**无法切换过去**。
- 实测尝试使用 `Video` 组件播放纯音频 `audio/mp4`（`.m4a`）流来走系统 `AVPlayer` 路由，结果会因缺少视频轨道导致手机端 Flutter Shadow 黑屏且无声。

### 影响
- 所有音乐、播客、有声书、外语听力、AI 语音伴侣类 rApp，在地铁/办公室/通勤等需要戴耳机的核心场景下都**无法在纯手机端使用**（只能外放）。

### 建议开放方案
1. 在 `audioPlayback.playFile` / `playResource` 的 `targets` 或路由选项中增加 **`system`**（或 `routePolicy: 'followSystem' | 'speaker'`）：在 iOS 端配置 `AVAudioSession` 为 `.playback`（或 `.playAndRecord` 携带 `.allowBluetoothA2DP` 且不强制 `overrideOutputAudioPort(.speaker)`），自动跟随用户已连接的 AirPods / 蓝牙耳机 / 眼镜音频输出，并支持切耳机时平滑续播不中断。
2. 开放 `targets: ['glasses']` 音频播放支持（如有对应硬件音频通道）。
3. 支持 `audioPlayback` 锁屏/退后台保活播放与系统锁屏媒体控制中心（iOS `MPNowPlayingInfoCenter` / `MPRemoteCommandCenter`）集成，避免一锁屏就停歌。

---

## 2. 【高优先级】开放系统“当前正在播放媒体”只读元数据与基础控制（如对接 Apple Media Service / AVRCP / Android MediaSession）

### 现状
- 目前公开 SDK 中没有读取手机当前系统媒体播放状态（歌名、歌手、专辑、播放/暂停状态、当前进度 `positionMs`、总时长 `durationMs`）的接口，也没有向系统发送切歌/暂停指令的接口。
- 实际上在 iOS 生态下，苹果官方通过蓝牙 **Apple Media Service（AMS）** 允许配对的蓝牙外设（智能手表、耳机、智能眼镜）直接读取原版 QQ 音乐 / Apple Music / 网易云音乐的正在播放信息与进度，并发送上一首/下一首/暂停指令（无需第三方音乐 App 单独适配，也不受 iOS 跨 App 沙箱限制）。
- Android 端也可由雷鸟宿主通过系统 `NotificationListenerService` / `MediaSessionManager` 统一获取。

### 影响
- 目前开发者想做“戴眼镜看原版音乐 App 歌词”，被迫在 rApp 里重新造一套音乐播放器（登录、拉歌单、下载缓冲），且受限于版权/协议及第 1 条的耳机限制，远不如用户继续用原版 QQ 音乐 / 网易云音乐 / Apple Music 顺手。

### 建议开放方案
新增受用户授权的只读 + 轻控模块（如 `mediaControl` / `nowPlaying`，对应新权限 `mediaSession`）：
- `nowPlaying.getState()` / `nowPlaying.onChange(cb)`：返回 `{ appName, title, artist, album, playbackState, positionMs, durationMs, playbackRate }`
- `nowPlaying.sendCommand('play' | 'pause' | 'toggle' | 'next' | 'previous')`
- **注**：在眼镜侧通过 BLE AMS（iOS）或宿主侧通过 MediaSession（Android）采集即可，无需歌词正文，第三方 rApp 拿到元数据+进度即可自行完成多源歌词同步、AI 音乐伴侣、运动配速音乐联动等丰富生态应用。

---

## 3. 【中优先级】完善 `Video` / 媒体组件对纯音频流与异常容错的处理

### 现状与真机实测现象
- 当 `Video({ source: { uri } })` 接收到纯音频 `audio/mp4`（`.m4a`）网络流时，iOS 端 Phone Shadow 未触发 `videoError` 回调，而是直接整页黑屏（仅保留顶部原生 `phoneShell` 标题栏），同时眼镜端 Scene 仍在继续运行。
- 另外 `audioPlayback` 目前仅支持本地沙箱文件，不支持直接传入已声明在 `networkHosts` 中的 HTTPS 音频 URL 渐进式边下边播。

### 建议改进
1. `Video` 遇到无视频轨道或不支持的媒体流时，应可靠触发 `videoError` 回调而不是导致 Phone Shadow 渲染器黑屏。
2. 建议 `audioPlayback` 增加 `playUrl({ url, headers?, ... })` 边下边播能力（遵循 `networkHosts` 白名单），减少音乐类 rApp 手动下载落盘双缓冲的复杂度与延迟。

---

## 4. 【中优先级】开发体验与编译器提示改进（顺带反馈两个实测踩坑）

1. **`Toast.show()` 在非 `UIScene` 模块调用的静态检查**：
   - 在外部业务类（如 `store.ts`）中调用 `Toast.show()` 时，`rapp check` / `rapp build` 均无报错，但编译器会在方法首行注入 `globalThis.rapp.__requireBuildContext()`，导致真机点击按钮时立即报 `UI_COMMAND_INVALID` 闪退。建议在 `rapp check` 阶段直接给出清晰的编译期错误提示，或在运行时允许无构建上下文时优雅降级显示到当前可见 Scene。
2. **不支持的样式/事件在真机上的报错信息**：
   - 当 `Column` 注册了 `.onEvent('wheel', ...)` 或 `Progress` 传入 `Slider` 专属的 `trackHeight` 时，`rapp check` 通过，真机仅报 `[NativeMicroCommandSink:emit] status=-2` / `UI_COMMAND_INVALID` 后首帧超时。建议在 `rapp check` 中按组件类型校验事件与样式白名单，或在运行时错误里带上具体的 `nodeType` 与 `property/event` 名称，能大幅缩短真机排错时间。

---

## 五、希望开放眼镜设备基础状态读取接口（电量 / 充电状态）

- **现状**：目前 `@rayneo/rapp-pack@1.0.0` 未提供读取眼镜电量百分比（例如 `device.battery()` / `onBatteryChanged`）及充电状态的公开 API。
- **场景诉求**：对于全天常驻型 HUD 应用（歌词、信息看板、效率监控），在镜片右下角显示眼镜剩余电量是非常核心的基础体验，希望后续版本开放只读的眼镜电量查询与变更订阅接口。

---

感谢雷鸟开放平台团队！目前的 `rapp dev` 局域网热更新、声明式 UI 双端同步（Phone + Glasses）与 `webSocketTrust` 自签名局域网通信体验都非常顺手，若能补齐 **蓝牙耳机音频路由**、**AMS/系统正在播放媒体接口** 与 **眼镜电量读取接口**，雷鸟 iO 上的常驻类 rApp 体验将直接上一个台阶！

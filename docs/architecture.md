# VA 代码结构

VA 是运行在 macOS 和 Windows 上的 Electron 桌面应用。主进程管理角色窗口、设置、会话及设备权限，渲染进程用 Three.js 加载模型并播放动作。每个角色实例都有自己的主进程。CLI 和 MCP 通过本机控制接口连接指定角色，省略 `--profile` 时默认连接 `default`。

```mermaid
flowchart LR
    UI["设置和桌面控件"] --> IPC["Electron preload / IPC"]
    CLI["CLI / MCP"] --> Control["本机控制接口"]
    Bot["AstrBot / OpenClaw"] --> Bridge["标准输入桥接，可经 SSH 或 Docker 目录"]
    Bridge --> Control
    Control --> Main["desktop/main.js"]
    IPC --> Main
    Tray["菜单栏 / 系统托盘"] --> Main
    Main --> Renderer["渲染窗口 · Three.js"]
    Main --> Agents["本地 Agent 和豆包客户端"]
    Main <--> Native["macOS / Windows 原生助手"]
    Main <--> Config["用户配置和会话状态"]
```

## 目录职责

| 位置 | 职责 |
| --- | --- |
| [`desktop/main.js`](../desktop/main.js)、[`desktop/preload.cjs`](../desktop/preload.cjs) | Electron 启动与退出，窗口生命周期，IPC 校验，各接入方式的切换，以及动作、语音和传感器调度。 |
| [`desktop/renderer.js`](../desktop/renderer.js)、[`desktop/avatar.js`](../desktop/avatar.js) | 渲染端命令，角色姿势、动画和表情，口型、拍照与鼠标互动。设置、气泡和桌面控制条分别使用独立窗口。 |
| [`desktop/model-files.js`](../desktop/model-files.js)、[`desktop/model-loaders.js`](../desktop/model-loaders.js)、[`desktop/model-library.js`](../desktop/model-library.js) | 模型路径与贴图资源解析，格式加载与预览，AI 娘模型包导入，以及模型库记录。 |
| [`desktop/actions.js`](../desktop/actions.js)、[`desktop/performance-config.js`](../desktop/performance-config.js)、[`desktop/character-performance.js`](../desktop/character-performance.js)、[`desktop/reply-presenter.js`](../desktop/reply-presenter.js) | 默认动作和表情，用户配置合并与校验，模型兼容性清单，把对话输入和输出映射为动作，以及把回复排入舞步或台词队列。 |
| [`desktop/integration.js`](../desktop/integration.js)、[`desktop/local-agent.js`](../desktop/local-agent.js)、[`desktop/vision-agent.js`](../desktop/vision-agent.js) | 接入方式、频道路由、本地 Agent 子进程、会话绑定记录、续接和 Agent 协议适配。 |
| [`desktop/hand-rig.js`](../desktop/hand-rig.js)、[`desktop/dance-steps.js`](../desktop/dance-steps.js) | macOS 和 Windows 共用手指绑定、手腕旋转分配、舞步采样和脚步平衡计算。 |
| [`desktop/senses.js`](../desktop/senses.js)、[`desktop/speech.js`](../desktop/speech.js) | 屏幕观察与音乐检测调度、朗读文本清理和分句。豆包客户端的联动、字幕和播放由 `doubao-client.js`、`doubao-captions.js` 与 `doubao-playback.js` 协作处理。 |
| [`desktop/local-reference-tts.js`](../desktop/local-reference-tts.js)、[`desktop/reference-tts.js`](../desktop/reference-tts.js)、[`desktop/speech-cache.js`](../desktop/speech-cache.js)、[`desktop/voice.js`](../desktop/voice.js) | GPT-SoVITS 和 CosyVoice2 的本机进程预热、HTTP 服务接入、语音缓存、流式播放与口型音量采样。 |
| [`bin/va.js`](../bin/va.js)、[`lib/`](../lib) | 参数解析、MCP 工具注册、`va bridge`、`va doctor`、桌面进程启动及本机控制协议。 |
| [`integrations/`](../integrations)、[`skills/va-desktop/`](../skills/va-desktop) | AstrBot、OpenClaw 插件与 Docker 目录桥接，以及 Agent 使用 VA 的操作说明。 |
| [`native/`](../native) | Swift 助手负责 macOS 的系统音频、实时转写及豆包客户端联动。Windows 有独立的豆包和音频采集助手，以及 SenseVoice 识别与音乐检测的 Python 入口。两端的安装包 CLI 启动器也位于此处。 |
| [`config/`](../config)、[`scripts/`](../scripts)、[`Makefile`](../Makefile) | 初始配置、按模型拆分的动作预设、Electron 打包、原生助手构建，以及混元模型制作和原包转换工具。 |

## 常见链路

### 单会话控制多个角色

[`desktop/profiles.js`](../desktop/profiles.js) 管理角色列表、启动和配置目录。默认角色沿用原数据目录，其他角色使用 `profiles/role-<编号>`。[`lib/control.js`](../lib/control.js) 按编号选择 macOS 套接字或 Windows 命名管道。[`desktop/agent-activity.js`](../desktop/agent-activity.js) 从会话事件提取工作状态，[`desktop/wake-name.js`](../desktop/wake-name.js) 匹配语音开头的角色名。

[`desktop/group-chat.js`](../desktop/group-chat.js) 通过当前 Agent 和会话的摘要识别同组角色。主角色通过 `group-join` 打开并加入其他角色。加入者在自己的 `agent.json` 中记录 `groupHost`，关闭独立接入。纯共享群聊由主角色调用一次 Agent。独立角色通过 `group-assign` 把 `groupAgent` 保存到各自的配置中。子会话只响应主角色的发言任务，关闭独立监听。主会话可以直接调用 `group-direct`，或先由主 Agent 编排发言任务。每次只向当前子会话传递该任务和最近四句对白，复用本机 Agent 的请求和取消逻辑，先校验完整的发言计划，再按顺序请求子会话。每句就绪后就把合成请求发给对应角色，播放队列只在上一句结束后才切换发言者。每次发言前重新校验会话。打断时通过本轮编号向全组发送取消信号，迟到的台词不会进入下一轮。

[`desktop/team-speech.js`](../desktop/team-speech.js) 用共享数据目录中的临时票据协调本机角色。票据只保存排序、进程号和随机编号。只有实际朗读需要排队，动作和 Agent 推理可以并行。发言者取得播放权后，用 `group-audio` 将朗读文本发给本组开着麦克风的角色。监听端在本机用 [`desktop/speech-echo.js`](../desktop/speech-echo.js) 比对当前和结束后 5 秒内的台词，先过滤回声，再处理唤醒和插话。只显示气泡或预合成时不发送此通知。用 `npm run test:team` 在三个隔离的 Electron 实例上验证 CLI、MCP、会话分派和中途打断。

### 模型与动作

模型先由 `bindModel` 校验路径及格式，并登记在 `va-app://desktop/assets/` 下。渲染端加载模型后会试渲染并报告骨骼、动画、表情目标及口型能力。用户切换模型时，主进程先要求渲染端检查，确认后再激活并保存路径。`model-check` 走同一检查流程，检查完成后释放临时模型。

两端安装包只内置 VA 封面 VRM。其他角色由 [VA-models](https://github.com/yincongcyincong/VA-models) 提供。模型目录固定到已发布提交，按需通过 SHA-256 校验后写入 `userData/catalog-models`。脚本和模型回归测试使用 `VA_MODEL_ASSETS` 指向独立模型仓库的 checkout。

`actions.js` 读取共用动作与表情，`model-action-presets.js` 从 `config/model-actions/` 加载各角色覆盖。Windows 通过 `windows-motion-config.js` 将同一批角色文件的 `windows`、`windowsStride` 合入对应动作。随后 `performance-config.js` 合并用户的 `performance.json`，主进程根据当前模型和兼容性选择生效参数。仓库内置预设在启动时加载。本机 `performance.json` 可通过设置、`va actions --reload` 或 MCP 热重载。[动作配置](motion-presets.md)

主进程管理手动任务、入站动作、回复表演及音乐跟随的调度。渲染端根据动作时长、表情、骨骼偏移和关键帧采样姿态，并计算手部与脚步的接触位置。

`va photo` 采集当前渲染画布。`va selfie` 先进入摆拍动作，再用专门的相机取景，输出透明 PNG。机器人插件将 PNG 转成频道附件。

### 对话与角色设定

一次启用一种对话接入。Codex、Claude Code、DeepSeek Harness、OMP、Antigravity 和自定义 Agent 由本机适配器管理。Antigravity 绑定前通过 ACP 验证 CLI 会话，使用 JSON 流接收由 VA 发起的对话回复。主进程将桌面角色的 Prompt、动作说明和回复语言要求交给 Agent，默认内容随界面语言选择。明确的动作请求可先在本机处理，Agent 的回复也可附动作与表情。[Antigravity 接入](sessions.zh-CN.md#接入-google-antigravity)

接入模式切换、Agent 配置修改和本机会话发送目标切换按请求顺序执行。修改接入配置后，同一次操作会更新运行态与回复监听。切换模式时，主进程停止旧接入的麦克风和自动表演，并清除待播放内容。切换本地会话时停止旧监听，保留历史记录并让加入的角色跟随新会话。

AstrBot 和 OpenClaw 负责模型调用和频道收发。插件转交入站动作、Prompt 请求与已发送的频道回复。直连和 SSH 使用 `va bridge` 的标准输入输出。Docker 插件把请求写入各自的挂载目录，[VA 主进程](../desktop/docker-bots.js)监听目录并调用与 CLI 共用的 [executeBotCommand](../lib/bot-bridge.js)。频道绑定存放在 `agent.json`。

### 回复与语音播放

动作和朗读可同时播放。动作命令静默执行，台词由 Agent 回复提供。启用回复朗读后，VA 可用 ZipVoice 或本机回环地址上的服务提前合成首段。主进程收到最终回复并核对文本、音色与合成参数后才播放。远程语音服务只接收已确认的回复。播放长回复时，VA 会提前准备下一段。[语音和口型](voice.zh-CN.md#语音和口型)

### 麦克风、系统音频与屏幕

豆包客户端通话的输出由对应平台的助手采集并回传字幕和音量。macOS 通过系统框架转写，Windows 可选择系统识别或 SenseVoice。系统音频字幕也使用本机识别，macOS 可再显示本机译文。Windows 的 Agent 麦克风和豆包字幕共用引擎与识别语言，系统音频字幕单独选择语言。[平台说明](../WIN.md#系统音频字幕与识别语言)

屏幕观察由 `senses.js` 调度，`desktopCapturer` 获取主显示器图像，由当前本地 Agent 识别。切换接入会丢弃上一接入的在途截图和待播放观察结果。`va_observe` 通过相同链路发起一次观察并返回文字结果。

## 配置与运行边界

应用将 Electron 的 `userData` 设为系统应用数据目录下的 `VA Desktop`。仓库中的 `config/` 提供初始模板。下表列出常用的运行配置。

| 文件 | 内容 | 覆盖路径 |
| --- | --- | --- |
| `settings.json` | 模型路径、视角、缩放、主题、界面语言、角色 Prompt、屏幕与音乐选项 | 使用 `userData` 下的默认路径 |
| `agent.json` | 当前接入方式、Agent 和机器人频道 | `VA_AGENT_CONFIG` |
| `character.json` | 角色名、默认台词 | `VA_CHARACTER_CONFIG` |
| `performance.json` | 用户动作及表情 | `VA_PERFORMANCE_CONFIG` |
| `voice.json` | 全局音色、参考录音与语音服务设置 | `VA_VOICE_CONFIG` |
| `ai-girls.json`、`local-agent-sessions.json` | 导入的模型目录和按 Agent 配置保存的会话绑定及历史 | 使用 `userData` 下的默认路径 |

Electron 渲染窗口启用沙箱和上下文隔离，使用 preload 暴露受控 IPC。CLI 在 macOS 通过用户独占的 Unix socket 接入，在 Windows 通过命名管道接入。机器人频道的身份来自机器人平台，VA 主进程提供频道路由和接入模式判断。

主进程与子角色通过 [lib/start.js](../lib/start.js) 确定启动目录。[lib/logger.js](../lib/logger.js) 将事件写入启动目录的 `logs/va.log`，写入失败时改用用户数据目录下的 `VA Desktop/logs/va.log`。每条记录包含角色编号 `profile` 和进程号 `pid`。调用方只传入诊断字段，例如动作编号、接入方式、状态和错误码。运行日志和单测文件会在应用打包时排除。

## 开发入口

`make dev` 编译 Swift 助手并从源码启动 macOS 应用。`npm test` 运行单测，`npm run test:desktop` 运行各平台的桌面回归场景。`bash scripts/package.sh app` 打包 macOS 应用，`npm run build:win` 打包 Windows 便携版。两端的 ASAR 打包校验都检查角色动作配置文件。`make integrations` 单独打包两个机器人插件。[Agent 自定义动作指南](agent-custom-actions.md) · [机器人接入指南](../integrations/README.md)

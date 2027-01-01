# 安装、开发与命令行

[VA 首页](../README.zh-CN.md) · [English](setup.md)

[安装与构建](#启动) · [测试与日志](#测试与日志) · [配置](#从命令行和-mcp-配置-va) · [内置动作](#操作桌面角色) · [接入 MCP](#接入-agent-和机器人)

## 启动

在发布页下载对应平台的文件。macOS 13 或更新版本的 Apple 芯片 Mac 使用 DMG，把 `VA.app` 拖到「应用程序」。豆包实时通话字幕需要 macOS 26 和可用的本机中文语音识别。Windows x64 使用便携 ZIP，完整解压后运行 `VA-win32-x64/VA.exe`。[GitHub Releases](https://github.com/yincongcyincong/VA/releases/latest)

本文档跟随 `main` 分支更新。已安装版本包含哪些功能，请查看对应的发布说明。[版本列表](https://github.com/yincongcyincong/VA/releases)

在仓库里安装依赖需要 Node.js 22.12 或更新版本。编译 Swift 助手和制作 DMG 需要目标架构的 Mac、Xcode Command Line Tools 和 macOS 26 SDK。

```bash
npm ci
```

| 操作 | 命令 | 产物或启动入口 |
| --- | --- | --- |
| macOS 从源码启动 | `make dev` | 编译 Swift 助手后打开 VA |
| 打包 macOS 应用 | `bash scripts/package.sh app` | `dist/VA-darwin-<架构>/VA.app` |
| 打包 macOS 安装盘 | `bash scripts/package.sh dmg` | `dist/VA-<版本>-mac-<架构>.dmg` 和 `dist/SHA256SUMS.txt` |
| 打包机器人插件 | `bash scripts/package.sh integrations` | `dist/integrations/` 中的 AstrBot ZIP 和 OpenClaw TGZ |
| 打包 Windows | `npm run build:win` | 打开 `dist/VA-win32-x64/VA.exe` 或 `dist/VA-win32-arm64/VA.exe`，保留同目录下的运行文件 |

Swift 助手需要在目标架构的 Mac 上编译，为豆包客户端联动、通话字幕和系统音乐检测提供支持。

Windows 版可用 `npm run build:win -- --arch=x64` 或 `--arch=arm64` 指定目标架构。本机朗读使用 Windows 已安装的 SAPI 音色。原生功能限制及本机测试记录见 [WIN.md](../WIN.md)。

用 `make build` 打包 macOS 应用，用 `make run` 启动已有的打包版本。在设置页右上角点击「退出 VA」，或运行 `make stop`，即可结束当前 VA 进程。

直接运行 `bash scripts/package.sh` 会生成 DMG，缺少项目依赖时会先运行 `npm ci`。如果已缓存对应的 Electron ZIP，可运行 `ELECTRON_ZIP_DIR=/路径/到/ZIP目录 bash scripts/package.sh dmg`。

封面角色是从封面设计重建的带贴图 VRM，支持骨骼动作、口型和表情。已有模型选择会随设置保存。可用 `va model default` 或在模型库选择「VA 封面角色」恢复默认。其他角色可从模型库中按需下载。[模型制作与署名](../assets/models/ATTRIBUTION.md)

在项目根目录也可用 `node bin/va.js start` 启动已打包的本机版本，或用 `node bin/va.js status --json` 查询状态。在 macOS 可把命令链接成 PATH 中的 `va`：

```bash
mkdir -p ~/.local/bin
ln -s "$PWD/bin/va.js" ~/.local/bin/va
```

### 测试与日志

在仓库运行 `npm test` 或 `make test`。测试使用临时配置、模拟截图和模拟 Agent，对外部服务和系统录制权限均无依赖。

在 Node.js 26 下运行 `npm run test:coverage`，统计 `bin/`、`desktop/`、`lib/` 和 `integrations/` 下的 JavaScript 覆盖率，包含测试从未加载的文件。

在桌面会话中运行 `node --test test/team-smoke.mjs`，用两个隐藏的 Electron 进程和模拟会话检查角色隔离。

在 macOS 26 的桌面会话中运行 `npm run test:desktop`，用临时配置和模拟麦克风测试模型升级与会话绑定。通过 `VA_TEST_ASAR` 指定打包后的 `app.asar`，同一命令也会测试包内代码和模型清单。

VA 将运行日志写到启动目录下的 `logs/va.log`。通过 `va start` 启动时，以执行命令时所在的目录为准。工作目录是磁盘根目录时，打包版使用 `.app` 或 `VA.exe` 所在的目录。从 VA 打开的其他角色沿用主角色的启动目录。可用每条记录中的 `profile` 区分角色。

如果启动目录无法写入日志，VA 会将出错的那条记录和后续日志改写到用户数据目录。macOS 上可运行 `tail -f "$HOME/Library/Application Support/VA Desktop/logs/va.log"`，Windows 上可打开 `%APPDATA%\VA Desktop\logs\va.log`。

日志每行一条 JSON，记录启动、模型检查、接入切换、对话结果、豆包绑定、动作和传感器状态。错误按错误码记录，聊天正文、截图、录音和 API 密钥仅用于各自的功能。日志达到约 2 MiB 时轮换，上一份保存在 `logs/va.log.1`。

## 命令行

新版安装包自带 CLI。可直接调用 macOS 应用内的 `/Applications/VA.app/Contents/Resources/va`，或在 Windows 解压目录使用 `.\VA-win32-x64\resources\va.cmd`。入口复用 VA 自带的运行时。将 macOS 的入口链接到 PATH 下的 `va`，或在 Windows 将应用内的 `resources` 目录加入用户 PATH，即可直接用 `va`。

「设置 → 智能体接入 → 连接诊断」会显示最近一次交互的识别、发送、回复和朗读阶段。点「检查连接」可核对当前目标、Agent 命令、麦克风权限和音色配置。也可以执行 `va doctor --json` 或调用 MCP 工具 `va_doctor`。检查过程不会采音、启动 Agent 或发送消息。

### 从命令行和 MCP 配置 VA

运行 `va config list --json` 查看配置组、操作、参数 JSON Schema 和示例。读取和修改配置需运行 VA。用 `get` 查看，用 `set` 合并变更，用 `run` 执行导入、绑定等操作。保存后即时应用。读取音色和接入配置时，密钥字段仅显示配置状态。

| 配置组 | 可操作内容 |
| --- | --- |
| `desktop` | 主题、说话风格、缩放、视角、窗口位置、鼠标穿透、屏幕观察、间隔和音乐 |
| `character` | 显示名、角色 Prompt 和默认台词 |
| `actions` | 按编号合并动作和表情，`null` 删除单个覆盖 |
| `voice` | 系统音色、ZipVoice、GPT-SoVITS、CosyVoice2 和参考录音 |
| `model-voice` | 查看当前角色使用的音色，按模型设置或清除专属朗读音色 |
| `agent` | 接入方式、本地 Agent 的命令、机器人路由和豆包通话字幕选项 |
| `model` | 使用模型文件或模型库编号，路径设为 `null` 恢复默认 |

```bash
va config get desktop --json
va config set desktop '{"view":"portrait","scale":55,"screenInterval":30}' --json
va config set agent '{"mode":"local","localAgent":{"provider":"claude"}}' --json
va config get character --json
va config run system-voices --json
va config run model-library --json
va config set model '{"id":"va-cover"}' --json
```

带密钥的 JSON 可用 `--file <文件>` 或 `--stdin` 传入。MCP 对应工具为 `va_config_list`、`va_config_get`、`va_config_set` 和 `va_config_run`。将 [VA Desktop Skill](../skills/va-desktop/SKILL.md) 提供给智能体，即可按相同配置组操作。

```bash
va config set desktop '{"windowPosition":{"x":100,"y":200}}' --json
va config set desktop '{"windowPosition":null}' --json
va config run model-preview '{"id":"va-cover"}' --json
va config run agent-voice-status --json
va config run agent-voice-start --json
va config run agent-voice-stop --json
va config run deepseek-install-role --json
va config run permissions-status --json
va config run permissions-open '{"kind":"microphone"}' --json
```

窗口坐标使用 macOS 的全局桌面坐标，允许副屏使用负坐标，`null` 恢复主屏幕默认位置。模型预览在设置窗口中打开，可旋转和缩放，也可传 `{"path":"/绝对路径/角色.vrm"}`。麦克风监听需要已绑定的本地 Agent 会话；macOS 需要 26 或更新版本，Windows 需要本机语音识别引擎和麦克风访问权限。DeepSeek 能力安装需要选中并绑定 DeepSeek Harness。豆包客户端可用 `doubao-client-open` 打开，用 `doubao-client-read` 读取当前绑定对话的最新回复。

`permissions-open` 接受 `screen`、`microphone`、`camera` 或 `accessibility`，由用户在 macOS 系统设置中授权。OpenClaw 和 AstrBot 的 VA 端频道可通过 `agent.channels` 设置，机器人凭据、插件权限和部署参数在对应服务的配置中管理。

### 操作桌面角色

```bash
va actions --supported --json
va wave
va act '侧步摇摆'
va actions --category '说话' --supported
va say '快听我说！'
va express '微笑'
va perform --action '挥手' --expression '微笑'
va view portrait
va act pose --expression smile
va photo --out /tmp/va-photo.png --clipboard --json
va stop
```

`va act` 接受动作编号或配置里的显示名称，`va express` 单独播放表情。当前模型支持的动作都可以直接用 `va <动作编号>` 播放。编号与内置命令同名或多个条目使用同一显示名称时，可用 `va act <编号>` 精确选择动作。

`va actions --supported` 列出当前模型能播放的动作和表情。改好 `performance.json` 后可用 `va actions --reload --supported` 重新读取，新增的编号和显示名称随后即可调用。

「设置 → 动作」按类别切换和预览动作。预览使用动作配置的默认表情。CLI 用 `va actions --category <类别>` 查看同一组动作，类别可填编号或中文名称。

| 类别 | 内置动作 |
| --- | --- |
| 舞蹈 `dance` | 侧步摇摆 `dance-side`、转身亮相 `dance-spin`、弹跳挥手 `dance-bounce`、摆胯律动 `dance-sway`、手臂波浪 `dance-arm-wave`、回眸转身 `dance-twist`、侧步摆臂 `dance-step-touch`、交替抬膝 `dance-knee-lift`、前后点步 `dance-front-back` |
| 说话 `speech` | 自然交谈 `talk-natural`、活泼讲述 `talk-lively`、思考式说话 `talk-thoughtful` |
| 问候 `greeting` | 挥手 `wave`、点头 `nod`、鞠躬 `bow` |
| 情绪 `emotion` | 喜悦 `happy`、生气 `angry`、难过 `sad` |
| 互动 `interaction` | 大笑 `laugh`、摸摸 `pet`、飞吻 `kiss` |
| 摆拍 `pose` | 摆拍 `pose`、双手比心 `pose-heart`、侧身亮相 `pose-hero` |
| 待机 `idle` | 待机 `idle`、左右观察 `idle-look`、放松站姿 `idle-shift` |

可以直接输入「跳个舞吧」「跳三个舞」或「跳一段手臂波浪」，也可以在菜单栏选择舞步。未指定舞步时，VA 轮换当前支持的舞蹈组动作。经典律动仍可用 `va act dance` 播放。动作命令本身静默执行。动作可以和 Agent 回复的字幕、朗读同时播放。点击「停止朗读」只停止语音和它的字幕。可用动作取决于当前模型的骨骼和动画。

侧步摆臂、交替抬膝和前后点步会同步抬脚、摆臂与转移重心，支撑脚在换重心时保持落点。这三支舞需要模型具备完整的双侧大腿、膝和脚踝骨骼。切到全身视角可看清脚步，例如 `va view full` 后执行 `va act dance-knee-lift`。

Windows 版的内置舞蹈都使用双腿交替落脚，并为长裙或鞋型不同的角色分别调整步幅、屈膝和抬脚。完整播放或中途停止后，姿势会过渡回待机。[Windows 动作与平台差异](../WIN.md#当前模型与动作)

`va act`、`va express`、`va say` 和 `va perform` 默认在后台播放并立即返回任务 ID。用 `va status --json` 查看当前任务，或在动作进行时调用 `va photo` 拍照。需要等当前任务结束时，CLI 可加 `--wait`，MCP 可传 `wait: true`。动作和朗读可以同时播放，各自已有任务时同类命令返回 `BUSY`。用 `va stop` 可打断。

照片是角色当前取景的透明 PNG。命令返回绝对路径，已有文件会保留。指定 `--clipboard` 时也会把图片放到系统剪贴板。更多命令见 `va --help`。

## 接入 Agent 和机器人

- **Codex 或其他支持 Agent Skills 的工具**可以发现 [va-desktop](../skills/va-desktop/SKILL.md)，并通过 `va` 或已连接的 MCP 调用桌面角色。
- **MCP 客户端**可添加名为 `va-desktop` 的本机 stdio 服务，命令填 `va`，参数填 `["mcp"]`。若客户端有独立 PATH，用 `va` 的绝对路径，或用 Node.js 绝对路径作为命令并传入 `bin/va.js` 的绝对路径与 `mcp`。可调用 `va_start`、`va_status`、`va_actions`、`va_perform`、`va_stop` 和 `va_photo`，其中照片直接返回 PNG。
- **机器人**可以在同一台 Mac 用子进程调用 `va ... --json`。成功会输出 `{"ok":true,...}`，失败会输出 `{"ok":false,"error":{"code":"...","message":"..."}}` 并返回非零退出码。拿到照片的 `path` 后，用自己的渠道上传附件。远端机器人需要在运行 VA 的这台 Mac 上部署一个能调用 `va` 的桥接进程。

桌面控制在 macOS 使用当前用户独占的 Unix socket，在 Windows 使用命名管道。Agent 的受限环境需要允许本机 IPC。

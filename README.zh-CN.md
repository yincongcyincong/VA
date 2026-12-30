<p align="center"><img src="docs/gallery/cover-portrait.png" width="180" alt="银蓝色卷发、系深蓝围巾的 VA 默认角色"></p>
<h1 align="center">VA · 桌面 3D 角色</h1>
<p align="center">简体中文 · <a href="README.md">English</a></p>

VA 是一款支持 macOS 和 Windows 的开源桌面应用，让 Codex、Claude Code 和 DeepSeek Harness 等 Agent 会话通过悬浮的 3D 角色与你互动。绑定已有会话后，你可以用麦克风发消息，角色会在桌面上显示字幕和朗读回复，也可以边说话边挥手或跳舞。

你可以导入自己的 3D 模型、复刻音色、自定义动作和表情，也可以让 Agent 通过 CLI 或 MCP 操作角色和拍照。接入 AstrBot 或 OpenClaw 后，VA 可以在桌面上呈现绑定频道的回复，并把角色自拍发回聊天。

[快速使用](#快速使用) · [默认形象](#默认形象) · [角色展示](#3d-角色展示) · [模型下载](https://github.com/yincongcyincong/VA-models) · [启动](#启动) · [命令行](#命令行) · [桌面互动](#配置与互动) · [智能体接入](#智能体接入) · [OpenClaw 和 AstrBot](#openclaw-和-astrbot) · [屏幕与音乐](#视觉-agent-与系统音乐) · [语音和口型](#语音和口型) · [Agent 使用指南](AGENTS.md) · [代码结构](docs/architecture.md) · [许可证](#许可证)

## 快速使用

**视频教程**

- 将新的 DeepSeek Harness 会话绑定到 VA，并通过 VA 与会话交流。[VA 绑定新 DeepSeek Harness 会话](https://www.bilibili.com/video/BV1Po1LzJE3d/)
- 看 DeepSeek Harness 接入 VA 后的跳舞和卖萌互动。[DeepSeek Harness 居然能跳舞卖萌](https://www.bilibili.com/video/BV1Ao1LzJED7/)

把下面的 Prompt 完整粘贴到你想绑定的本机 Codex、Claude Code 或 DeepSeek Harness 会话。DeepSeek Harness 用第一行来识别这条会话。

<details>
<summary>复制快速使用 Prompt</summary>

```text
VA 快速使用

请在本机启动 VA，把它绑定到你正在回复我的这条会话，并开启麦克风识别和回复朗读。请实际执行并检查结果。

1. 如未安装，从 https://github.com/yincongcyincong/VA/releases/latest 下载对应平台的安装包并校验 SHA256SUMS.txt。Apple 芯片 Mac 将 DMG 中的 VA.app 放到「应用程序」后打开。Windows x64 完整解压 ZIP 后运行其中的 VA.exe。确认 VA 已就绪。
2. 使用安装包附带的 CLI。Mac 的入口是 /Applications/VA.app/Contents/Resources/va，Windows 的入口是解压目录下 VA-win32-x64\resources\va.cmd。后续命令用带引号的完整路径代替 va，PowerShell 用 & 执行。先运行 va start --json，再运行 va doctor --json 查看接入检查。只有旧安装包缺少入口时，才在单独目录克隆 https://github.com/yincongcyincong/VA.git，用 Node.js 24 或更新版本运行 npm ci，再用 node <VA 仓库目录>/bin/va.js 代替 va。如旧版不支持 doctor，使用 va status --json 检查。
3. 根据当前客户端绑定会话，再用 va chat-status --json 核对 provider 和 sessionId。
   - Codex：运行 va chat-bind-current --json。
   - Claude Code：在当前会话的 Bash 或 PowerShell 工具中读取 CLAUDE_CODE_SESSION_ID。若变量为空或无法确认对应的是当前会话，向我确认当前的本机 Claude Code 会话 UUID。确认 ID 和项目目录后，执行 va config set agent '{"mode":"local","localAgent":{"provider":"claude","cwd":"<当前 Claude 会话的项目绝对路径>"}}' --json，将 cwd 替换为实际路径。接着执行 va chat-bind <会话UUID> --json。
   - DeepSeek Harness：运行 va chat-bind-current --provider deepseekharness --json。如无法唯一识别会话，向我确认当前会话 ID，再用相同命令加 --id <会话ID>。
   若返回 VA_UPDATE_REQUIRED，用主分支源码构建新版。Mac 用 bash scripts/package.sh app，Windows 用 npm run build:win。退出旧版 VA，启动构建得到的应用后重试。
4. 开启回复朗读。执行 va config set agent '{"localAgent":{"speakReplies":true}}' --json，沿用已配置的可用音色。Mac 上如果 DeepSeek Harness 桌面会话还需要 VA 桥接，运行 va config run deepseek-install-role --json。若返回 restart: true，提示我重开 DeepSeek Harness 后继续这条会话。
5. 开启语音识别。Mac 需要 macOS 26 和 VA 的麦克风权限。Windows 先执行 va config run voice-recognition-status --json，确认识别已就绪。必要时告诉我需要授权的权限或缺少的语音组件。就绪后执行 va config run agent-voice-start --json，再用 va config run agent-voice-status --json 确认正在监听当前绑定的会话。
6. 完成后在当前聊天回复「绑定成功，语音识别和回复朗读已开启。」绑定确认只用文字回复。
```

</details>

## 默认形象

首次启动 VA 时，你会看到 **VA 封面角色**。她转身或跳舞时，卷发、围巾和衣摆会随动作摆动。页首特写和下方的正背面图都由 VA 用同一个模型渲染。

<p align="center">
  <img src="docs/gallery/cover-avatar.png" width="246" alt="VA 默认 3D 角色的正面">
  <img src="docs/gallery/cover-avatar-back.png" width="246" alt="VA 默认 3D 角色的背面">
</p>

默认模型支持骨骼动作、表情和口型。新版用本机 Hunyuan3D-2mv 分别重建头部和身体。macOS 和 Windows 共用同一份内嵌贴图的 VRM。源码路径为 `assets/models/VA Cover.vrm`，打包后位于 `app.asar` 内的同一相对路径。运行 `va model --json` 查看当前模型，用 `va model default` 切回默认形象。[下载默认形象](assets/models/VA%20Cover.vrm) · [混元建模心得](docs/hunyuan3d-cover-notes.md) · [模型署名](assets/models/ATTRIBUTION.md)

## 3D 角色展示

在 [VA Models 模型库](https://github.com/yincongcyincong/VA-models#downloads) 查看角色预览并下载 VRM，包括《凡人修仙传》的[银月](https://github.com/yincongcyincong/VA-models/tree/main/assets/models/yin-yue)和[宋玉](https://github.com/yincongcyincong/VA-models/tree/main/assets/models/song-yu)。下载后，在「设置 → 模型库 → 预览本机文件」中打开。

| DeepSeek | Claude | GPT | Gemini | GLM |
| :---: | :---: | :---: | :---: | :---: |
| <img src="docs/gallery/deepseek.png" width="150" alt="VA 中的 DeepSeek 角色"> | <img src="docs/gallery/claude.png" width="150" alt="VA 中的 Claude 角色"> | <img src="docs/gallery/gpt.png" width="150" alt="VA 中的 GPT 角色"> | <img src="docs/gallery/gemini.png" width="150" alt="VA 中的 Gemini 角色"> | <img src="docs/gallery/glm.png" width="150" alt="VA 中的 GLM 角色"> |

| Grok | Qwen | Kimi | MiniMax | 豆包 |
| :---: | :---: | :---: | :---: | :---: |
| <img src="docs/gallery/grok.png" width="150" alt="VA 中的 Grok 角色"> | <img src="docs/gallery/qwen.png" width="150" alt="VA 中的 Qwen 角色"> | <img src="docs/gallery/kimi.png" width="150" alt="VA 中的 Kimi 角色"> | <img src="docs/gallery/minimax.png" width="150" alt="VA 中的 MiniMax 角色"> | <img src="docs/gallery/doubao.png" width="150" alt="VA 中的豆包角色"> |

以上十款 AI 娘的图片均由 VA 渲染。两端使用同一批 VRM，腿部初始姿态、鞋底和衣物蒙皮等静态修正随模型提供。模型由 ApprenTice 制作，角色设计基于 ZipZipPipe 的《大 AI 与小 AI 们》，展示图沿用 CC BY-NC-SA 4.0。[AI 娘全家桶原帖](https://www.aplaybox.com/details/model/3uR3BbUTlkUW) · [模型署名及许可](https://github.com/yincongcyincong/VA-models/blob/main/assets/models/ai-girls/LICENSE.md)

**DeepSeek 其他形象**提供泳装和珍珠白蕾丝两套混元 V3，在两端的模型库中均可下载。 [预览及下载](https://github.com/yincongcyincong/VA-models/tree/main/assets/optional-models)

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

Windows 版可用 `npm run build:win -- --arch=x64` 或 `--arch=arm64` 指定目标架构。本机朗读使用 Windows 已安装的 SAPI 音色。原生功能限制及本机测试记录见 [WIN.md](WIN.md)。

在设置页右上角点击「退出 VA」，或运行 `make stop`，即可结束当前 VA 进程。

直接运行 `bash scripts/package.sh` 会生成 DMG，缺少项目依赖时会先运行 `npm ci`。如果已缓存对应的 Electron ZIP，可运行 `ELECTRON_ZIP_DIR=/路径/到/ZIP目录 bash scripts/package.sh dmg`。

封面角色是从封面设计重建的带贴图 VRM，支持骨骼动作、口型和表情。已有模型选择会随设置保存。可用 `va model default` 或在模型库选择「VA 封面角色」恢复默认。其他角色可从模型库中按需下载。[模型制作与署名](assets/models/ATTRIBUTION.md)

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

VA 将运行日志写到启动目录下的 `logs/va.log`。通过 `va start` 启动时，以执行命令时所在的目录为准。直接打开打包应用且系统提供的工作目录是磁盘根目录时，以 `.app` 的所在目录为准。可运行 `tail -f logs/va.log` 跟踪日志。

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

带密钥的 JSON 可用 `--file <文件>` 或 `--stdin` 传入。MCP 对应工具为 `va_config_list`、`va_config_get`、`va_config_set` 和 `va_config_run`。将 [VA Desktop Skill](skills/va-desktop/SKILL.md) 提供给智能体，即可按相同配置组操作。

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

Windows 版的内置舞蹈都使用双腿交替落脚，并为长裙或鞋型不同的角色分别调整步幅、屈膝和抬脚。完整播放或中途停止后，姿势会过渡回待机。[Windows 动作与平台差异](WIN.md#当前模型与动作)

`va act`、`va express`、`va say` 和 `va perform` 默认在后台播放并立即返回任务 ID。用 `va status --json` 查看当前任务，或在动作进行时调用 `va photo` 拍照。需要等当前任务结束时，CLI 可加 `--wait`，MCP 可传 `wait: true`。动作和朗读可以同时播放，各自已有任务时同类命令返回 `BUSY`。用 `va stop` 可打断。

照片是角色当前取景的透明 PNG。命令返回绝对路径，已有文件会保留。指定 `--clipboard` 时也会把图片放到系统剪贴板。更多命令见 `va --help`。

## 接入 Agent 和机器人

- **Codex 或其他支持 Agent Skills 的工具**可以发现 [va-desktop](skills/va-desktop/SKILL.md)，并通过 `va` 或已连接的 MCP 调用桌面角色。
- **MCP 客户端**可添加名为 `va-desktop` 的本机 stdio 服务，命令填 `va`，参数填 `["mcp"]`。若客户端有独立 PATH，用 `va` 的绝对路径，或用 Node.js 绝对路径作为命令并传入 `bin/va.js` 的绝对路径与 `mcp`。可调用 `va_start`、`va_status`、`va_actions`、`va_perform`、`va_stop` 和 `va_photo`，其中照片直接返回 PNG。
- **机器人**可以在同一台 Mac 用子进程调用 `va ... --json`。成功会输出 `{"ok":true,...}`，失败会输出 `{"ok":false,"error":{"code":"...","message":"..."}}` 并返回非零退出码。拿到照片的 `path` 后，用自己的渠道上传附件。远端机器人需要在运行 VA 的这台 Mac 上部署一个能调用 `va` 的桥接进程。

桌面控制在 macOS 使用当前用户独占的 Unix socket，在 Windows 使用命名管道。Agent 的受限环境需要允许本机 IPC。

## 配置与互动

可以用 `make run` 启动已有的打包版本、`make build` 生成本机 `.app`、`make stop` 退出。

鼠标靠近角色或底部控制条所在位置时，顶部显示角色名，底部显示拖动把手和设置齿轮。拖动名字或把手移动角色，重启后会回到上次摆放的位置。点击齿轮可打开设置，开启鼠标穿透时也可使用。还可以从菜单栏「VA」选「设置…」、按 **Control + Option + V** 或执行 `va settings`。设置里的「角色大小」滑块可实时调整 40–110%，也可以执行 `va scale 55`。默认大小为 68%，调整后会保存。关闭鼠标穿透后，单击角色就能触发摸摸，无需接入智能体。杜兵等有头部骨骼的角色会歪头，羚羚羊等静态模型会整体轻跳、左右晃动。拖动模型仍可旋转视角。

「桌面角色 → 界面主题」可在经典、樱花漫画、星夜霓虹之间切换。主题会同时应用到设置窗口和桌面对话气泡。

设置窗口右上角的「界面语言」下拉框可以选中文或 English。设置、控制条和菜单会立即切换，重启后沿用上次选择。VA 下一轮发送的默认角色 Prompt、动作说明和回复语言要求也会一起切换。自定义人设原样保留，语音识别语言独立设置。CLI 可执行 `va config set desktop '{"language":"en"}' --json`，用 `zh-CN` 切回中文。MCP 对应 `va_config_set` 的 `desktop` 配置组，`va_prompt` 可查看当前语言的完整 Prompt。正在进行的豆包通话可点「同步通话提示词」应用新语言。

![桌面角色设置中的模型检测、界面主题、角色大小、视角和鼠标穿透](docs/screenshots/desktop.png)

「设置」中的「桌面模型」可以选择 PMX、VRM、GLB、glTF、FBX 或 OBJ。通过终端切换可用 `va model "/path/to/character.vrm"`，查询用 `va model --json`，恢复默认用 `va model default`。导入成功后会记住模型路径。带外部资源的模型请连同贴图、`.bin` 或 `.mtl` 一起解压，保留相对目录结构。

导入前会检查文件、可见网格和实际渲染结果，检测通过后才替换当前角色。可先点「检测模型…」或执行 `va model-check "/path/to/character.glb" --json`，预查骨骼、表情目标和动画片段。检测失败会保留当前角色。模型能渲染时，缺少部分贴图会显示提醒。

「设置 → 模型库 → 3D 模型」默认只列出 VA 封面角色和 10 款标准版 AI 娘。安装包内置封面角色，AI 娘可点「下载并预览」或「下载并使用」从 [VA Models](https://github.com/yincongcyincong/VA-models) 下载，之后可离线使用。其他目录角色和已导入模型包中的角色可按名称搜索。本机文件可通过「预览本机文件…」打开。

![模型库的默认角色 3D 预览、模型搜索和导入入口](docs/screenshots/model-library.png)

包警长（Paul）是用混元重建的可选角色，支持眨眼、挥手和舞蹈。可在模型库中下载，也可导入本机 VRM。 [下载包警长 VRM](https://github.com/yincongcyincong/VA-models/blob/main/assets/models/paul/Paul.vrm?raw=true) · [模型署名](https://github.com/yincongcyincong/VA-models/blob/main/assets/models/ATTRIBUTION.md)

原包提供七款静态 GLB，DeepSeek、Claude 和 GPT 提供 Blender 5.2 源文件。安装 Blender 5.2 或更新版本后，可以用以下命令为这三款导出 GLB。脚本保留已有的 GLB，导出后在模型库重新导入解压目录。

```bash
blender --background --factory-startup --disable-autoexec --python-exit-code 1 --python scripts/export-ai-girls.py -- "解压后的 AI 娘全家桶目录"
```

动作版支持内置舞步、基础表情和五种口型。需要从原包重新生成 VRM 时，启用 Blender 的 VRM 插件，再将文件导出到另一个目录。[Blender VRM 插件](https://vrm-addon-for-blender.info/en-us/installation/)

```bash
blender --background --disable-autoexec --python-exit-code 1 --python scripts/export-ai-girls-vrm.py -- \
  "解压后的 AI 娘全家桶目录" "动作版输出目录"
```

也可以在系统浏览器打开模之屋或 VRoid Hub，或粘贴两站的模型详情链接。下载其他模型后请保留贴图，用「预览本机文件…」加载。预览通过后可以点「设为桌面角色」。

PMX 和 VRM 的内置动作取决于模型的骨骼和表情。GLB、glTF 和 FBX 可以给动作绑定文件自带的片段。OBJ 适用于静态展示。可用动作和表情会在设置的预览页标出。

### 自定义动作

角色空闲时会在原有呼吸和眨眼之间穿插待机动作。VA 每隔约 18–32 秒从当前模型支持的「待机」动作里选一个，例如左右观察或放松站姿，连续两次会尽量选不同动作。待机动作保持静默，收到对白或动作指令时会让位。

在「设置 → 动作」打开 `performance.json`。编辑并保存后点「重新加载配置」，也可执行 `va actions --reload`。配置出错时，VA 会保留上一份可用配置。配置路径可用 `VA_PERFORMANCE_CONFIG` 指定。

从源码维护内置动作时，每个角色在 `config/model-actions/` 下有独立 JSON。调单个角色的舞步、比心或手势，只改对应文件。Windows 专用动作参数也放在同一份角色配置中。共用动作仍由 `config/action-presets.json` 提供。日常自定义可继续编辑本机的 `performance.json`。[角色配置索引](config/model-actions/index.json) · [字段与示例](docs/motion-presets.md)

![动作设置中的类别、舞步预览和重新加载配置按钮](docs/screenshots/actions.png)

让 Agent 代做时，使用 [Agent 自定义动作指南](docs/agent-custom-actions.md) 或仓库里的 [VA Skill](skills/va-desktop/SKILL.md)。

动作和表情的编号使用小写英文字母、数字和连字符，首位为字母。下例适用于具有对应 PMX 表情的模型，新增的「眨眼问好」可以从设置预览，也可执行 `va act hello-wink`。

```json
{
  "actions": {
    "hello-wink": {
      "label": "眨眼问好",
      "category": "greeting",
      "seconds": 2.5,
      "motion": "wave",
      "expression": "wink",
      "dialogue": ["嗨，我看到你啦！"]
    }
  },
  "expressions": {
    "wink": {
      "label": "单眼眨眼",
      "pmx": { "ウィンク": 0.8 },
      "vrm": { "blinkLeft": 0.8 }
    }
  }
}
```

- `motion` 可复用内置动作，`clip` 可指定模型里的动画片段，例如 `"clip": "Run"`。骨骼姿势可写成 `"bones": {"头骨名称": [0, 12, 8]}`，三个值分别是 X、Y、Z 轴的角度。骨骼、片段和表情目标沿用模型检测显示的名称。
- 自定义动作可通过 `category` 加入上表中的类别，省略时归入「自定义」。旧动作配置和动作编号仍可使用。
- 表情的权重为 0 至 1。PMX 用 `pmx`，VRM 用 `vrm`，其他带形变目标的模型用 `morphs`。MCP 的 `va_actions` 和命令行的 `va actions` 会列出当前配置。

| 样本 | 下载来源 |
| --- | --- |
| Fox（GLB，含 3 段动画） | [Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Fox) |
| BoxTextured（glTF，含独立贴图和 BIN） | [Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/BoxTextured) |
| Seed-san（VRM 1.0） | [VRM Consortium](https://github.com/vrm-c/vrm-specification/tree/master/samples/Seed-san) |
| Blocky Characters（含 FBX、OBJ、GLB） | [Kenney 在 OpenGameArt 的下载页](https://opengameart.org/content/3d-rigged-characters) |

在「设置 → 桌面角色」修改「角色名称」。保存后，角色名牌、菜单、台词和角色 Prompt 都可以使用新名称。在「设置 → 动作」选中动作，可编辑全局台词或当前角色的专属台词。编辑台词或 Prompt 时，用 `{{name}}` 引用当前名称。MCP 用 `va_character` 读取角色信息，命令行可用 `va character --json`。[动作台词配置](docs/motion-presets.md#动作级字段)

MCP 的 `va_actions` 和 `va_prompt` 会读取运行中的动作、表情和角色名。改完动作配置后用 `va_reload_actions`，再从 `supported: true` 和 `supportedExpressions` 选择编号。`va_perform` 静默表演，`va_say` 单独朗读并显示对白。`va_selfie` 可传入 `action` 和 `expression`，在表演过程中抓拍并返回 780 × 1040 的透明 PNG。CLI 可用 `va selfie --action pose-heart --expression smile --out /tmp/va-selfie.png --json`，也支持当前模型可用的自定义动作。省略动作时使用默认摆拍。角色隐藏或 VA 退出时也可以自拍。

## 智能体接入

从「设置 → 智能体接入」或菜单栏「VA → 智能体接入…」打开，也可执行 `va chat`。VA 一次启用一种接入。选择「关闭」会暂停自动交互、屏幕观察和音乐跟随。

- **本地 Agent** 支持 Codex、Claude Code、DeepSeek Harness、OMP、Antigravity 或自定义 Agent。先选择 Agent 并保存工作目录，留空时使用 VA 启动目录。
- **豆包客户端** 绑定本机已登录的豆包文字对话，支持本机语音字幕和口型；Windows 使用独立助手。[客户端设置](#本机豆包客户端)
- **AstrBot / OpenClaw** 在 VA 保存目标频道，在机器人频道对话，VA 在角色旁展示回复。[安装与使用](#openclaw-和-astrbot)

### 多角色同屏与工作状态

在「设置 → 智能体接入 → 本地 Agent」给主角色绑定一个会话。在「多角色互动」下拉选择已有角色，或选「新建角色」并填入角色编号，点「添加到当前会话」。需要换模型或音色时点「打开角色设置」。

原角色使用 `default`，原有配置保留。其他角色的配置在应用数据目录的 `VA Desktop/profiles/role-<编号>/` 下。编号区分于显示名，英文字母会转成小写。为角色取读音容易区分的名字。每个角色单独保存模型、位置、音色和人设。

**点名对话**。小蝶是主角色时，只开小蝶的麦克风和自动朗读。把羚羚羊加入后，说「羚羚羊，讲个故事」，就由羚羚羊用自己的音色回答。也可以先叫名字，再在 8 秒内说出请求。

```bash
va config run group-join '{"id":"小雪"}' --json
va --profile 小雪 settings
va --profile 小雪 status --json
va --profile 小雪 act wave
va config run profile-list --json
va --profile 小雪 quit
```

「设置 → Agent 提醒」可关闭工作状态提示。Codex、Claude Code、DeepSeek Harness 和 OMP 的会话有新事件时，角色名旁会显示可识别的阶段，例如查阅文件、运行测试和任务完成。点带箭头的提示可尝试打开对应会话。只有客户端记录了等待输入事件时才会显示「等你确认」，请在原客户端审批。其他 Agent 由 VA 发起请求时可显示开始和结束状态。提示不展示工具参数，状态动作会让位给正常表演和朗读。

一个 `va mcp` 服务可以管理多个角色。用 `va_profile_list` 查角色编号，`va_group_status` 查主会话成员。组队工具的顶层 `profile` 是主角色，`id` 是要添加或移出的角色。配置、动作、语音和拍照工具的顶层 `profile` 是实际操作的角色。省略时使用服务启动时的角色，默认是 `default`。例如用 `va_config_get` 传入 `{"profile":"ray","section":"agent"}` 查看 Ray 的主角色和子会话。即使独立接入显示为 `off`，有 `groupHost` 就表示由主角色调度。用 `va_profile_open` 传入 `{"id":"ray","settings":false}` 可以按原配置打开角色，不弹出设置窗口。

已安装 DeepSeek 桌面插件的用户如需跨角色匹配 Prompt，请重新同步角色能力并重启 DeepSeek Harness。

### 主会话调度独立子会话

在主角色的「多角色互动」里选角色和 3D 模型。每个角色可以选一种会话方式。

- **共享主会话**是默认选项，由主 Agent 为它写台词。
- **新建独立子会话**让你指定 Agent、模型和工作目录。第一次发言时才创建会话，后续沿用返回的 ID。
- **绑定已有子会话**需要选择 Agent 并填写会话 ID。用「按上次配置打开」可以重新启动已保存的角色。

只在主角色开启麦克风。比如让 Ray 提出方案、Luna 找一个风险，主会话可以一次下发两项任务。每个子会话会收到自己的任务、角色设定和本轮最近 4 句对白。Ray 拿到台词就可以先说，Luna 同时根据 Ray 的回答准备下一句。不同角色可以并行合成语音，播放始终按主会话安排的顺序进行。前一位说完，下一位才开口。

VA 会在本机比对正在朗读和刚读完的台词，过滤角色互相点名、换人时延迟返回的转写和部分同音误识别。开启麦克风且支持回声消除时，群聊和剧场中可以直接说「都停下」，即使启用了名字唤醒也不用先叫名字。也可以点「停止互动」或调用 `va_group_stop`。整组会停止朗读、取消待处理的发言任务并丢弃剩余台词。

```bash
va config run group-assign '{"id":"ray","agent":{"provider":"claude","newSession":true}}' --json
va config run group-assign '{"id":"luna","agent":{"provider":"codex","newSession":true}}' --json
va config run group-status --json
va config run group-direct '{"orders":[{"role":"ray","instruction":"建议一条周末徒步路线"},{"role":"luna","instruction":"根据前面的建议，提醒一项风险"}]}' --json
```

只在初次设置时运行 `group-assign`。续接时用 `"sessionId":"实际会话ID"` 替换 `"newSession":true`。外层的 `avatar.id` 或 `avatar.path` 选择 3D 模型，`agent.model` 指定支持切换的语言模型。切换主会话会保留子会话的上下文。请为每个独立角色分配不同的会话，移出角色前可通过 `group-status` 留存子会话 ID。

主会话可以直接用 `va_group_assign` 和 `va_group_direct`，也可以通过 `va_config_run` 执行 `group-assign` 和 `group-direct`。混合编排时，独立角色填 `instruction`，共享角色填 `text`。每次最多 12 项，默认朗读，传 `"speak":false` 可以只显示气泡。子会话请求失败时本轮停止，已发出的任务可能已写入各自的会话历史。

接入 [VA Skill](skills/va-desktop/SKILL.md) 或 MCP 后，可以直接把下面这段话发给已绑定的主会话。

> 看看我的 VA 角色列表。让 ray 用 Claude、luna 用 Codex，各自保留独立会话。已有匹配的会话就沿用，没有再创建。让 ray 推荐一条周末徒步路线，再让 luna 根据它的回答提醒一项风险。用各自的音色依次朗读，不开启麦克风。

| 要做的事 | MCP 工具 |
| --- | --- |
| 查询、启动、关闭角色 | `va_profile_list`、`va_profile_open`、`va_profile_close` |
| 添加共享角色、分配独立子会话、移出成员 | `va_group_join`、`va_group_assign`、`va_group_leave` |
| 查看成员、下发任务、播放共享台词、停止互动 | `va_group_status`、`va_group_direct`、`va_group_play`、`va_group_stop` |
| 查询参数、读写单个角色配置、执行配置操作 | `va_config_list`、`va_config_get`、`va_config_set`、`va_config_run` |

### 同会话群聊与剧场

主角色切换会话后，加入的角色会一起切换，无需逐个绑定。加入会关闭该角色原来的接入，保留历史记录。移出后接入保持关闭。已各自绑定到同一会话的在线角色也会自动组队，点「跟随当前会话」可改为由主角色统一控制。默认自动判断互动模式，也可以选「群聊」「剧场」或「不参与」。

只开一个麦克风即可。开启名字唤醒后，先叫一个角色的名字，再说请求。

- 「杜兵，今天去哪儿？」由杜兵单独回答。
- 「小蝶，你们觉得晚饭吃什么？」让大家接话，群聊最多 6 句。
- 「小蝶，让拉布拉多警长和杜兵演一段森林探险的故事。」只让点到的两位出演，剧场最多 12 句。

全部角色共享会话时，VA 把演员的人设和可用动作发给主 Agent，一次生成整轮台词。每人用自己的气泡、表情和动作轮流回应。需要声音时，在主角色上开启「自动朗读回复」。点「停止互动」可中止整轮并丢弃剩余台词。

```bash
va config run group-status --json
va chat "大家演一段森林探险" --speak
va config run group-stop
```

通过 `va_config_set` 设置 `desktop.groupMode`（`auto`、`group`、`theater`、`off`）。MCP 的 `va_config_run` 支持 `group-join`、`group-leave`、`group-status`、`group-chat`、`group-play` 和 `group-stop`。在已绑定的 Agent 会话内，请直接用 `group-play` 播放编好的对白，避免用 `group-chat` 再次请求当前会话。

### 绑定并打开本地会话

在加载了 [va-desktop Skill](skills/va-desktop/SKILL.md) 的任一本机 Codex 会话里说「绑定VA」，Codex 会调用 `va chat-bind-current --json`。VA 自动找到当前会话的 ID 和工作目录，必要时启动应用。各本地 Agent 通过 CLI 或 MCP 发起绑定时，当前轮的绑定确认只在聊天里显示，下一轮起按原设置展示或朗读。MCP 客户端可用 `va_config_run` 的 `chat-bind-current` 并传入 `parameters.id`。

每次绑定只监听当前会话。之前的会话留在历史记录中，随时可以重新绑定。

点「创建会话」会在已保存的工作目录打开所选 Agent，首条消息在 Agent 里输入。Codex 优先打开 ChatGPT 桌面端的新聊天，桌面端不可用时使用终端。Claude Code 在终端打开，并用预先生成的会话 ID 自动绑定。新开的 Codex、OMP 等会话可在发出首条消息后用完整会话 ID 绑定。Codex CLI 可从 `/status` 查看会话信息。Claude Code 已有会话的 ID 与 `claude --resume <会话ID>` 使用的相同。[Codex CLI 会话信息](https://developers.openai.com/blog/mastering-codex-remote-for-engineering) · [Claude Code 会话命令](https://code.claude.com/docs/zh-CN/commands)

安装了 DeepSeek Harness 桌面端时，VA 可以使用其中的 `dsh` 命令。「创建会话」会打开 DeepSeek Harness，工作区和新会话在其侧栏中选择。[DeepSeek Harness 桌面端](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.md)

要直接用 DeepSeek Harness 会话和桌面角色互动，在 VA 选择「智能体接入 → 本地 Agent → DeepSeek Harness」，绑定会话，然后点「同步角色能力」。首次配置后退出并重新打开 DeepSeek Harness。后续对话会读取 VA 中当前的角色名、人设和模型支持的动作。VA 会接收这条会话的新回复、显示字幕，并按回复触发动作。打开「自动朗读回复」后也会读出台词。[DeepSeek Harness Prompt 扩展机制](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/system-prompt.md)

会话绑定记录里的「打开并绑定」会切到对应的 DeepSeek Harness 会话，等客户端确认后再恢复 VA 的绑定。也可以通过 CLI 和 MCP 的配置操作 `chat-open-session` 使用同一功能。

OMP 的「打开并绑定」会在终端恢复该会话。VA 会同步 DeepSeek Harness 的会话标题，并跳过已归档会话。每条记录都可以移除，也可以清空当前 Agent 的记录。清理只影响 VA 的绑定，Agent 中的原会话仍可使用。

「会话绑定记录」按当前选中的 Agent 展示。新绑定的会话成为 VA 的当前发送目标；对已绑定的记录也可以点「设为发送目标」。VA 的主动发信和麦克风输入只发往这个目标，已绑定的其他会话仍会显示后续回复。「解除绑定」会停止监听指定会话并保留记录，重启 VA 会恢复仍绑定的会话。「打开并绑定」会恢复记录的工作目录，绑定并打开对应客户端。Codex 优先在桌面端打开原会话，Claude Code 在终端打开。Codex 原会话有写入锁时，可以在原窗口继续聊天。[桌面端会话链接](https://learn.chatgpt.com/docs/app/commands)

在已绑定的 Codex、Claude Code、DeepSeek Harness 或 OMP 原客户端聊天时，VA 会在主角色旁显示当前会话的新回复。开启「自动朗读回复」后，默认的「简短播报」只用当前音色读一句「Agent 名：回复首句」，完整内容留在会话里。在「会话回复朗读方式」选「完整朗读」可改回读整段回复。编辑器或终端在前台且最近 1 分钟内用过键盘或鼠标时不出声，只显示完整气泡并点头；在其他应用里时照常播报。Agent 等你审批或回答时，即使你正在打字也会提醒一次。其他应用正在使用麦克风，或 Zoom、Teams、腾讯会议、飞书、钉钉、Webex 在前台时，VA 只显示气泡，不出声也不做动作。VA 的角色 Prompt 会要求 Agent 在回复第一句写结果。开会静音、打字时静音、等待确认提醒和首句写结果都可以在「设置 → Agent 提醒」分别关闭，对应 `desktop` 配置的 `quietInMeetings`、`quietWhileFocused`、`announceWaiting` 和 `outcomeFirst`。用 `va chat` 或麦克风发送的消息，回复仍完整朗读。

![本地 Agent 的会话绑定记录](docs/screenshots/local-agent.png)

```sh
va integration local
va chat-use codex
va chat-bind <会话ID>
va config run chat-sessions --json
va config run chat-open-session '{"ref":"绑定记录返回的 ref","bind":true}'
va config run chat-restore-session '{"ref":"绑定记录返回的 ref"}'
va config run chat-unbind-session '{"ref":"绑定记录返回的 ref"}'
va config run chat-clear-sessions '{"provider":"omp"}'
va config run chat-create-session
va chat "我们刚才聊到哪里了？" --speak
```

### 接入 Google Antigravity

1. 安装 Google Antigravity CLI，在终端运行 `agy` 并登录。VA 会查找官方安装位置，也支持在 `agent.localAgent.antigravity.command` 中填写自定义安装路径。[Google 安装指南](https://antigravity.google/docs/getting-started/)
2. 在「设置 → 智能体接入 → 本地 Agent → Antigravity」设置工作目录。「创建会话」会打开 `agy`。发出首条消息后，退出该会话，用 `agy conversations list --limit 0` 查完整 ID，再在 VA 绑定。想继续 Antigravity App 中的旧对话，可在 CLI 输入 `/resume`，从 **Other** 导入并绑定生成的 CLI 会话副本。[会话管理](https://antigravity.google/docs/cli/conversations/) · [导入 App 对话](https://antigravity.google/docs/cli/commands/resume#importing-from-the-antigravity-app)
3. VA 先通过 `agy acp` 验证会话能否续接，成功后才更新绑定。会话记录里的「在终端打开」单独打开终端，关闭该会话后，可点「重新绑定」或「设为发送目标」。CLI 和 MCP 可分别用 `chat-open-session` 和 `chat-restore-session`。[Antigravity ACP](https://antigravity.google/docs/cli/acp)
4. 可以通过 `va chat` 或 VA 的麦克风续聊。VA 随每轮消息传入角色 Prompt，用回复触发字幕、动作和可选朗读。Antigravity 的接入范围是由 VA 发起的文字对话。[CLI 输入输出协议](https://antigravity.google/docs/cli/headless/)

```sh
va integration local
va chat-use antigravity
va chat-bind "<完整会话 ID>"
va chat "你好，挥个手吧" --speak
va doctor --json
```

要从 VA 直接新建并自动绑定会话，选好 Antigravity 后运行 `va config run chat-create-session '{"message":"你好"}' --json`。

MCP 客户端可用 `va_config_set` 的 `agent` 配置组传入 `{"mode":"local","localAgent":{"provider":"antigravity"}}`，再用 `va_config_run` 的 `chat-bind` 传入 `{"id":"完整会话 ID"}`。如果希望在 Antigravity App 的原对话中直接让角色做动作，可以在 App 里注册 VA 的 [MCP 服务](AGENTS.md#连接-mcp-和-skill) 并调用 `va_perform`。[Google MCP 配置](https://antigravity.google/docs/mcp)

### 角色 Prompt

在「设置 → 桌面角色 → 角色 Prompt」的输入框编辑角色背景、说话方式和动作命令。默认内容包含 `va actions --supported --json`、`va act wave`、`va act pose-heart` 以及舞步、表情和自拍示例。`{{actionCommands}}` 会根据当前模型和动作配置展开命令清单。Prompt 随桌面设置保存到 `~/Library/Application Support/VA Desktop/settings.json`，旧版配置中的人设和接入指令会在升级时合并到这个输入框。

VA 在发送时自动加入多角色规则，不改写输入框里的人设。共用会话时，以本轮指定的角色和编号为准，各角色保留自己的性格和说话方式。例如对小蝶说「你觉得羚羚羊怎么样」，只有小蝶回答。明确说「小蝶和羚羚羊一起打招呼」时，Agent 才可以分别控制这两个角色。

用 `va config set character '{"prompt":"…"}'` 或 MCP 的 `va_config_set` 更新同一个输入框。运行 `va prompt` 可查看发送给本地 Agent 的完整版，`va prompt --voice` 输出豆包和机器人频道的版本。已绑定豆包客户端时，可点「同步角色能力」更新当前会话。OpenClaw 的同步仍通过插件选项 `workspacePrompt` 开启。[Prompt 与动作配置](docs/agent-custom-actions.md#对话如何触发动作)

接入配置保存在 `~/Library/Application Support/VA Desktop/agent.json`。命令行可用 `va integration [off|local|doubao-client|astrbot|openclaw]` 切换。自定义 Agent 在 `localAgent.custom.command` 填可执行文件的绝对路径，`args` 填参数。VA 通过 stdin 传入一行 JSON，其中包含 `message`、`prompt` 和 `sessionId`。适配器通过 stdout 返回带 `reply` 和 `sessionId` 的 JSON。屏幕观察请求的 `sessionId` 为 `null`，图片作为 `image.mime` 和 Base64 格式的 `image.data` 传入。

### 向本地 Agent 说话

在「设置 → 智能体接入 → 本地 Agent」选择 Agent 并绑定会话，然后在「向 Agent 说话」点「开始监听」。Mac 需要 macOS 26、麦克风权限以及所选语言的本机识别资源。在「设置 → 语音 → Agent 麦克风」选择简体中文或 English (US)。切换后再点「开始监听」，首次使用新语言时系统可能下载识别资源。CLI 可以执行 `va config set voice '{"agentMicLanguage":"en-US"}' --json`，MCP 对应 `va_config_set` 的 `voice` 配置组。[Apple Speech](https://developer.apple.com/documentation/speech)

Windows 在「设置 → 语音 → 语音识别」选择 Windows 系统识别或 SenseVoice，以及识别语言。所选语言用于 Agent 麦克风和豆包字幕，切换后重新开启监听。使用系统识别时按需安装 Windows 对应语言的语音识别组件，并在麦克风隐私设置中允许桌面应用访问。使用 SenseVoice 时先运行 `va config run voice-recognition-status --json` 检查识别环境。监听状态会显示实际识别语言。[Windows 语音识别与 SenseVoice](WIN.md#可选的-sensevoice-中文字幕)

在「智能体接入 → 本地 Agent → 向 Agent 说话」勾选「叫角色名字后才发送」，再点「开始监听」。说「小雪，帮我看看测试结果」，Agent 只收到「帮我看看测试结果」。也可以只叫「小雪」，看到「请说指令」后在 8 秒内补充一句。发送后重新等待名字。修改名字或开关后需重新开始监听。

名字唤醒在本机匹配句首的角色名。可以直接说「小蝶，帮我看看今天的天气」，也可以先叫「小蝶」，在 8 秒内再说指令。两个字及以上的中文名允许一个字被识别成同音同调的字，例如「小碟」。多角色共用主角色的麦克风，请选读音不同的名字。未匹配的话不会发给 Agent。同组角色发言时，支持插话的设备可以直接叫名字提出新问题，上一轮整组停讲。CLI 可用 `va --profile 小雪 config set voice '{"wakeByName":true}'` 设置，开启监听仍是独立操作。默认关闭名字唤醒时，VA 将识别完成的文字自动发到当前绑定的会话。开启「自动朗读回复」后，看到「VA 正在说话，可以直接开口打断」时，插话会停止当前角色的朗读，丢弃剩余分句和排队语音。上一轮语音提问的回复即使稍后才返回，也不会补读。普通单人对话中，Agent 已经开始的任务和角色动作会继续。VA 使用回声消除来减少把自身朗读识别成输入的情况。设备无法启用回声消除时，朗读结束后会恢复监听。

macOS 的可插话模式检测到约 720 毫秒的连续静音时，会请求本机识别器提前输出最终转写。运行 `va config run agent-voice-status --json`，或用 MCP 的 `va_config_run` 调用 `agent-voice-status`，可查看当前设备是否可以插话（`canInterrupt`）以及是否正在处理插话（`interrupting`）。

macOS 上，DeepSeek Harness 的桌面 `standard` 会话由已打开的桌面客户端继续处理。首次使用或升级后如果 VA 提示同步角色能力，点「同步角色能力」，退出并重新打开 DeepSeek Harness，再开启监听。桌面会话沿用自身的权限和审批设置。

监听默认关闭，退出 VA 或变更 Agent、会话绑定时会停止。也可以在设置页点「停止监听」，或从 VA 菜单栏点「停止 Agent 语音输入」。

### 本机豆包客户端

![豆包客户端的对话绑定、角色能力同步和通话字幕选项](docs/screenshots/doubao-client.png)

Windows：在豆包客户端登录并打开一条有聊天记录的对话，进入 VA「智能体接入 → 豆包客户端」点击「绑定当前对话」。支持读取新回复、使用 VA 当前音色朗读、从 VA 发文字及同步角色能力，也可调用豆包自己的朗读按钮。请保持绑定对话打开；输入框存在其他草稿或切换到另一条对话时会拒绝发送。Windows 构建会编译并携带独立的 .NET 客户端与字幕助手。

Windows 通话字幕（实验性）：先在豆包开始通话或朗读，再在 VA 勾选「允许采集默认扬声器的所有播放声音」并点「开始字幕」。此兼容实现会采集默认扬声器上的混合声音，包含其他应用，请暂停其他应用音频。需要 Windows 本机语音识别组件，优先使用中文；识别在本机进行，不保存录音。转写可能有同音错字，混合英文指令的准确度较差。字幕和口型跟随豆包原声，开启期间不再重复用 VA 音色朗读文字回复。切换输出设备后需要停止并重新开始。可选识别明确动作词；麦克风选项只处理本机动作请求，扬声器出声时抑制回声，建议戴耳机。下文的系统录音授权和 Apple 识别资源说明适用于 macOS。

Windows 可在「语音 → 语音识别」统一为智能体麦克风输入和豆包字幕选择本机 SenseVoice Small INT8，支持普通话和中英混说，使用语音活动检测按句显示字幕。[安装及引擎选择](WIN.md#可选的-sensevoice-中文字幕)。

在 macOS「系统设置 → 隐私与安全性」按所用功能授权。

| 功能 | 权限位置 | 授权给 |
| --- | --- | --- |
| 从 VA 发文字（包括自动同步通话提示词）、读取对话回复、调用豆包的朗读按钮 | 辅助功能 | VA |
| 在豆包里打电话或按住空格说话 | 麦克风 | 豆包 |
| 在 VA 显示豆包的语音字幕和口型 | 录屏与系统录音 → 仅系统录音 | VA |
| 让 VA 在豆包客户端通话中识别你说的动作请求 | 麦克风 | VA |

如果「辅助功能」列表没有 VA，点「添加」并选择 `dist/VA-darwin-arm64/VA.app`。打开开关时，macOS 可能要求用触控 ID 或登录密码确认。「系统录制权限…」可以从 VA 的字幕设置页打开录制授权。

1. 在「智能体接入 → 豆包客户端」点「打开豆包」。用豆包内已登录的账号，打开已有对话或点「新对话」，等输入框加载。
2. 给 VA 开启「辅助功能」后，回到 VA 点「绑定当前对话」。关掉设置窗口后仍会在桌面显示新回复。切换接入方式、退出 VA 或点「解除绑定」会结束绑定。
3. 在豆包客户端发送文字或按住输入框的空格说话。新回复会显示在角色旁的桌面气泡里。「用豆包朗读最近回复」调用豆包客户端自己的朗读按钮。
4. 点「同步角色能力」或运行 `va chat-context`，把共用 Prompt、角色名称和动作说明发到绑定的豆包文字对话。从 VA 发本次绑定后的第一条普通消息时，也会附上能力说明。有在本机安排的跳舞请求时，VA 会在下一条发给豆包的文字里补充动作反馈。

如果同步角色能力或从命令行发送失败，先检查 VA 的「辅助功能」，再打开绑定的豆包对话并清理草稿。VA 会查找豆包的「发送」按钮，并确认豆包接受了输入；豆包输入框里已有其他草稿时会保留该草稿。

#### 打电话和字幕

1. 按上表给豆包开启麦克风，并给 VA 开启系统录音。字幕需要 macOS 26，首次启动时可能下载 Apple 的中文识别资源。[Apple 本机语音识别](https://developer.apple.com/documentation/speech/speechanalyzer)
2. 如果 VA 字幕已经开着，先点「停止字幕」。在豆包客户端选择「更多技能 → 打电话」，等电话接通。
3. 回到「VA → 智能体接入 → 豆包客户端」，点「开始字幕」。豆包播放下一句回复后，字幕会显示在角色旁的气泡和 VA 设置页。字幕可以独立使用。自动同步提示词需要豆包的聊天输入框可用。
4. 想在通话里直接让角色做动作时，开始字幕前勾选「识别麦克风里的动作请求」，并允许 VA 使用麦克风。VA 用本机转写判断你说的请求，识别后会播放对应动作。麦克风识别随字幕停止。

点「开始字幕」时，VA 会自动把通话提示词发到豆包的文字对话。macOS 使用当前打开的对话，空白新对话也可以直接接收第一条提示词。Windows 优先使用已绑定的对话，未绑定时尝试绑定当前打开的对话。提示词会列出当前模型支持的舞步、动作和表情。豆包可以用「我现在跳一段侧步摇摆」这类自然说法，VA 根据通话字幕选择动作。设置页会显示发送结果。若通话界面隐藏了文字输入框，可以回到原对话，点「同步通话提示词」再拨打。通话是否继承文字历史由豆包客户端决定，也可以点「复制通话提示词」，在通话中直接说给豆包听。文字对话仍用「同步角色能力」发送原有的角色 Prompt。

VA 通过 Core Audio 采集豆包及其音频助手的输出，中文转写在 Mac 本机完成。豆包的播放音量也会驱动角色口型、点头和说话手势。字幕只包含豆包播放的声音，麦克风仍由豆包客户端使用。关闭 VA 设置窗口后字幕可继续显示。点「停止字幕」、退出 VA 或切换接入方式会释放音频采集。

字幕状态会依次显示等待豆包出声、已收到音频和正在显示字幕。可以在豆包选一条回复点「朗读」测试。听到朗读后如果仍停在等待状态，可以用同页的「系统录制权限…」检查授权。打电话接不通时，可以先停止字幕、重启豆包，再按上述顺序重拨。

打开「让本机模型根据通话内容决定是否做动作」时，VA 把识别完成的片段交给 Mac 上的模型判断。优先用 Apple Intelligence。Apple Intelligence 不可用时使用 macOS 的中文句向量模型，在语义与表演请求或舞蹈庆祝足够接近时触发。设置页会提示所用方式。这个判断由 VA 在本机依据豆包的语音回复完成。[Apple 设备端模型](https://developer.apple.com/documentation/foundationmodels/systemlanguagemodel)

## OpenClaw 和 AstrBot

启动 VA，在「设置 → 智能体接入」选择 OpenClaw 或 AstrBot。机器人沿用自己配置的语言模型，VA 显示绑定频道的回复。开启「朗读机器人回复」后，角色会发声并同步口型。

插件源码随仓库提供。`dist/` 是本机生成的目录，从 GitHub 克隆或下载源码后，在仓库根目录执行以下命令即可生成安装包。

```bash
bash scripts/package.sh integrations
```

### 安装 OpenClaw 插件

在 OpenClaw Gateway 所在的运行环境进入 VA 仓库，执行以下命令直接使用插件源码。也可以把打包命令生成的 `dist/integrations/openclaw-va-desktop-<版本>.tgz` 放到 Gateway 所在的环境，用 `openclaw plugins install` 安装该文件。[OpenClaw 插件安装](https://docs.openclaw.ai/cli/plugins/install)

```bash
openclaw plugins install --link "$PWD/integrations/openclaw"
```

插件 ID 是 `va-desktop`。在配置里把 `command` 数组指向 Gateway 能调用的 VA 命令，例如同机运行时用 `["va"]`。在目标频道以授权账号发送 `/va route`，将返回的 `channel`、`target`、`accountId` 和 `sessionKey` 填入 VA。

### 安装 AstrBot 插件

运行上述打包命令后，在 AstrBot 管理面板的「插件 → 安装插件 → 从文件安装」上传 `dist/integrations/astrbot_plugin_va.zip`。设置插件的 `command` 为 Bot 能执行的 VA 命令，例如同机运行时用 `va`。在目标频道以授权账号发送 `/va route`，将返回的 UMO 填入 VA 的「目标频道」。[AstrBot 插件安装](https://docs.astrbot.app/use/plugin.html)

| OpenClaw 频道设置 | AstrBot 频道设置 |
| --- | --- |
| ![OpenClaw 的目标频道、渠道、账号 ID 和会话 Key](docs/screenshots/openclaw.png) | ![AstrBot 的目标频道和机器人回复朗读开关](docs/screenshots/astrbot.png) |

同机运行时，Bot 与 VA 使用同一登录用户。远端 Bot 可通过 SSH 调用 VA。Docker 插件通过各自的共享目录与运行中的 VA 通信。两个 Bot 共用一个 Telegram token 时，每次只开启一个 Telegram 适配器。[Docker 配置与迁移](integrations/README.md#docker)

OpenClaw 按频道的配对或访问策略授权，AstrBot 允许管理员或插件 `allowed_user_ids` 中的账号控制角色。配对后，授权账号可直接在频道输入以下命令。

| 发送 | 结果 |
| --- | --- |
| `/va selfie` 或 `/va selfie pose-heart smile` | 使用默认摆拍，或按动作编号和表情编号拍照。机器人只发回一张 780 × 1040 的透明 PNG。 |
| `/va act dance` 或 `/va act dance-arm-wave` | 桌面角色跳指定舞步。其他动作编号见上面的「舞蹈」一栏。 |
| `/va act wave` | 桌面角色静默挥手。 |
| `/va say 你好，很高兴见到你` | 桌面角色显示这句台词并朗读。 |

在 VA 配置的 OpenClaw 或 AstrBot 频道里，授权用户发「跳个舞吧」即可让 VA 表演。插件在机器人调用模型前处理这条请求。AstrBot 注册了 `va_desktop_selfie`，Agent 调用后会把照片发到当前频道。也可以用表中的命令直接自拍或选舞步。

绑定 Telegram 后，可以直接发「给我发张自拍」。AstrBot 和 OpenClaw 都会在调用模型前让 VA 拍照，把 PNG 作为唯一回复发回绑定的聊天。更新 Docker 中的机器人插件后，重启对应的容器让修改生效。

给 VA 单独配置了 OpenClaw 工作区时，可开启 `plugins.entries.va-desktop.config.workspacePrompt`。VA 会在绑定对话进入模型前，把共用 Prompt、当前角色名和动作清单同步到 `agents.defaults.workspace` 下 `SOUL.md` 的 VA 区块。`SOUL.md` 会用于该工作区的会话。AstrBot 会在授权账号的绑定对话里自动追加同样的 Prompt。机器人发出的「我来挥手」等回复会在 VA 上触发对应动作。[OpenClaw 工作区](https://docs.openclaw.ai/concepts/agent-workspace)

## 视觉 Agent 与系统音乐

在 VA 的「设置 → 屏幕与音乐」分别开启屏幕观察和音乐跟随。两项功能默认关闭，角色隐藏时暂停。观察间隔可选 `10s`、`30s`、`1min`、`5min`、`10min`、`30min`、`1h`、`6h`、`24h`，默认 `10s`。截屏按间隔发起，分析较慢时只保留一张最新待处理截图。也可用 `va sense interval 30`、`va sense screen on` 和 `va sense music on`，状态可用 `va senses --json` 查询。首次使用时，在 macOS 的「隐私与安全性 → 屏幕与系统音频录制」授权 VA，然后退出并重新启动。源码模式下，macOS 可能将授权归给启动 VA 的终端。

![屏幕观察的间隔选项、录制权限入口和音乐跟随开关](docs/screenshots/screen-and-music.png)

屏幕观察把截图交给当前选择的本地 Agent。Agent 使用远端服务时，画面可能由 Agent 发给其模型服务。切换到豆包客户端或机器人频道时，屏幕观察会暂停。MCP 客户端可用 `va_observe` 请求一次观察并取得文字结果，用 `va_senses` 查看状态。

macOS 上已选用一种交互接入时，可独立开启音乐跟随。音频分类在本机进行。

音乐识别使用 macOS 的本机音频分类，分析系统输出。检测到音乐会播放角色的预设舞步，音乐停止或关闭开关时会停下。鼠标穿透关闭时，点角色可以打断自动动作并播放摸头动作。桌面打包会编译音频组件，源码开发可用 `make dev` 编译并启动。

## 摄像头拍照与问答

```bash
va camera --out /tmp/va-camera.jpg
va camera --ask '照片里有哪些物品？' --agent codex
```

`va camera` 使用默认摄像头，只拍一张 JPEG，拍完释放摄像头。首次使用时按操作系统提示授权。加上 `--ask` 会把照片和问题交给配置的视觉 Agent，并返回答案。支持 Codex、Claude Code、OMP 和能接收图片的自定义 Agent。可用 `--agent` 和 `--model` 临时指定本次使用的 Agent 或模型。问答在独立请求中进行，使用远端模型时照片会发送给该服务。问答时同时指定 `--out` 可以保存照片。

MCP 的 `va_camera` 可以把 JPEG 交给当前调用的 Agent。传入 `question` 时，由 VA 发起照片问答并返回文字答案。

## 系统音频字幕

在 macOS 26 或更新版本中，打开「设置 → 语音 → 系统音频字幕」，选择视频或会议使用的语言，再打开开关。首次使用时，按系统提示允许 VA 在「屏幕与系统音频录制」中录制系统音频。VA 会转写各应用播放的声音，字幕显示在角色旁和设置里。关闭设置窗口后仍可使用，关闭开关或退出 VA 会停止采集。在系统音频字幕与豆包通话字幕之间切换时，先关闭当前字幕。

字幕在本机生成，首次使用某种语言时可能需要下载语音识别模型。系统音频字幕仅实时处理播放声音。想显示译文，可以在开启字幕前选择目标语言，并在 macOS「通用 → 语言与地区 → 翻译语言」下载对应的语言包。设置页只显示与当前原文对应的译文。翻译未完成或语言包缺失时，可以先看原文。

![macOS 语音设置中的 Agent 麦克风语言、系统音频字幕和本机翻译](docs/screenshots/system-captions.png)

```bash
va config run system-captions-status --json
va config run system-captions-start '{"language":"en-US","translateTo":"zh-CN"}' --json
va config run system-captions-stop --json
```

状态查询返回支持的语言和当前字幕。省略 `translateTo` 时只显示原文。MCP 使用 `va_config_run` 的同名操作，启动时把语言放进 `parameters`。 [va-desktop Skill](skills/va-desktop/SKILL.md)

Windows 也能在同一设置页为默认扬声器的播放声音生成本机字幕，识别使用 Windows 系统引擎或 SenseVoice，字幕语言在此单独选择。Windows 当前只显示原文，CLI 和 MCP 请省略 `translateTo` 或传空字符串。启用开关后开始采集，关闭开关或退出 VA 即停止。系统音频字幕与豆包字幕每次启用一种。[Windows 字幕与识别设置](WIN.md#系统音频字幕与识别语言)

## 语音和口型

「设置 → 语音」可选择**本机音色**、**ZipVoice**、**GPT-SoVITS**、**CosyVoice2**。选择本机音色后，点击「搜索本机音色或语言」即可浏览列表，也可以输入「中文」或「婷婷」来筛选。VA 会先显示上次读取的音色，再在后台更新列表。当前选择会自动保存，「试听当前音色」会播放测试台词。更多音色可在 macOS「系统设置 → 辅助功能 → 阅读与朗读 → 系统声音」中下载，完成后回到 VA 点「刷新」。命令行可用 `va config run system-voices --json` 查看音色名称，再用 `va config set voice '{"provider":"system","systemVoice":"Tingting"}' --json` 切换。[Apple 朗读音色设置](https://support.apple.com/zh-cn/guide/mac-help/mchlp2290/mac)

![语音设置中的全局和角色音色切换、本机中文音色搜索结果](docs/screenshots/system-voice.png)

同一页的「说话风格」可选自然聊天、活泼雀跃、轻声思考或舞台演说。风格会调整说话动作，并按所选合成服务支持的参数改变语速和音量。「活泼雀跃」抬手更频繁，「轻声思考」会歪头，「舞台演说」手势更开阔。豆包客户端通话的口型跟随客户端播放的原声。

收到台词时先显示气泡，音频就绪后开始朗读，口型跟随音频。语音合成会跳过 Emoji、颜文字和表情代码，字幕保留这些内容。长回复按句号等句末标点分段，第一段合成后即可播放。播放当前段时会提前合成下一段，字幕跟着切换。角色可以边做动作边说话。同一句台词使用相同的服务、音色和风格时会重用已经合成的音频。缓存只保留在本次 VA 运行的内存中。

### 为角色设置专属音色

在「设置 → 语音」选择「当前角色」。默认跟随「全局默认」，可以给角色单独选合成模型、参考录音或音色，再点「试听当前音色」。切换角色时，角色先显示，对应音色在后台读取，ZipVoice 在后台预热。合成服务地址和 ZipVoice 的运行路径在「全局默认」中维护。

支持把音色和模型一起保存。例如，把 `Paul.voice.json` 和参考录音放在 `Paul.vrm` 同一个目录。VA 会按模型文件名读取 `.voice.json`。录音使用相对路径，可放在模型目录或其子目录。把三个文件一起移动后，重新导入模型即可。用户在设置里保存的专属音色优先。

```json
{
  "provider": "zipvoice",
  "zipvoice": {
    "referenceAudio": "Paul-Reference.wav",
    "referenceText": "这里填写录音的准确台词。"
  }
}
```

```bash
va config get model-voice --json
va config set model-voice '{"model":{"id":"va-cover"},"voice":{"provider":"system","systemVoice":""}}' --json
va config run voice-preview --json
va config set model-voice '{"voice":null}' --json
```

上例的 `systemVoice: ""` 使用操作系统默认朗读音色。可通过 `va config run system-voices --json` 查询已安装的音色名称。`model` 可传模型库编号 `id` 或本机文件 `path`，省略时设置当前角色。`voice: null` 恢复跟随全局。MCP 使用 `va_config_get` 和 `va_config_set` 的 `model-voice` 配置组，通过 `va_config_run` 的 `voice-preview` 试听当前角色，传 `{"scope":"global"}` 可试听全局音色。

### ZipVoice

VA 使用 **Sherpa-ONNX + ZipVoice-Distill INT8** 从参考录音复刻音色，支持中文和英文。VA 启动时会后台加载已启用的模型。用 Apple M4 的 4 个 CPU 线程和一段 3.3 秒参考音测试，预热后的三条 15–25 字中文台词约 0.61–0.99 秒生成完整音频。[ZipVoice 模型和示例](https://k2-fsa.github.io/sherpa/onnx/tts/zipvoice.html)

1. macOS 可在项目目录运行 `make zipvoice-tts`，安装器会在 `~/Library/Application Support/VA Desktop/zipvoice-tts` 创建 Python 虚拟环境并下载模型。Windows 用户在「运行路径」中填写已安装 sherpa-onnx 的 Python 和模型目录。参考录音要使用 24 kHz 单声道 16 位 PCM WAV，也可安装 FFmpeg 并将其加入 PATH，由 VA 处理其他 WAV、M4A 和 MP3。详情见 [Windows 适配说明](WIN.md)。
2. 打开「设置 → 语音 → ZipVoice」，选择约 3 秒的清晰人声录音，支持 WAV、M4A、MP3。VA 会在本机识别录音内容。点「保存并使用 ZipVoice」，再点「试听当前音色」。VA 会按原路径读取录音。
3. 保存并试听音色。动作命令本身静默执行。要让角色边做动作边说话，请开启当前接入的回复朗读，让 Agent 把台词写在回复正文中。口型会跟随合成音频。日常合成失败时会回退到系统音色，试听会显示错误。

录音和朗读文本在本机处理。CLI 和 MCP 也能配置同一音色。

```bash
va config set voice '{"provider":"zipvoice","zipvoice":{"referenceAudio":"/path/to/reference.wav","referenceText":"你好，我在这里。"}}' --json
```

### 接入 GPT-SoVITS 或 CosyVoice2

**本机 GPT-SoVITS v2** 使用默认地址且 9880 端口空闲时，VA 会在选中音色后预加载本机模型和参考录音。首次试听也能拉起进程。请使用 3 到 10 秒的清晰录音。VA 按 API V2 的标点分段逐段合成并播放首段，保留原语速、停顿和 32 kHz 单声道输出。生成速度跟不上播放时会延后开口，减少句中断音。同一路径的录音内容发生变化后会重新提取特征。进程通过管道通信，切换音色、退出或空闲五分钟后释放。已有服务、自定义地址和未安装本机环境时沿用 HTTP。

运行目录是 macOS 的 `~/Library/Application Support/VA Desktop/gpt-sovits-runtime` 或 Windows 的 `%APPDATA%\VA Desktop\gpt-sovits-runtime`。将兼容的 Python 环境置于 `.venv`，[GPT-SoVITS 源码](https://github.com/RVC-Boss/GPT-SoVITS/tree/6d51ffceafbf240145619af4c92408a6e54b7924)置于 `source`，保留 v2 默认配置。在 `source/GPT_SoVITS/pretrained_models` 下准备 `gsv-v2final-pretrained`、`chinese-hubert-base`、`chinese-roberta-wwm-ext-large` 和 `fast_langdetect/lid.176.bin`，在 `source/GPT_SoVITS/text/G2PWModel` 准备多音字模型，英文发音数据置于 `nltk_data`。安装包不包含这些模型。开发环境可运行 `node scripts/benchmark-local-voices.mjs` 静音测试三种本地语音。

Apple 芯片 Mac 可使用已安装的本机 MLX 环境。保留 CosyVoice2 默认地址，VA 检查到本机 50000 端口空闲时，会在选中音色或试听时启动独立 Python 进程，通过标准输入输出通信，不开放新端口。启动时预加载模型，按录音内容和原文在内存中缓存最近两份参考特征。MLX 缓存上限为 4 GiB，模型权重和推理时正在使用的内存单独计算。短句整段生成，长句分块推理，生成速度较慢时增加播放缓冲。切换到其他语音、退出 VA 或空闲五分钟后释放本机进程。

本机运行目录为 `~/Library/Application Support/VA Desktop/cosyvoice2-runtime`。需已有 `.venv/bin/python`（兼容 MLX 的 Python 3.12 环境）、`model`、`hf` 及与模型匹配的 `inference-overlay`、`vendor`、`pure-deps`。VA 不会自动下载模型。已有服务占用默认端口、设置自定义地址或缺少本机运行环境时，沿用 HTTP 接入。

使用独立服务时，先按项目文档安装并启动所选服务。在「设置 → 语音」选对应的页签，填写服务地址并选择参考录音，点击「保存并使用」，再试听。试听台词跟随 VA 的桌面界面语言。CosyVoice2 需要录音原文，VA 会在本机识别。

- **GPT-SoVITS** 默认地址是 `http://127.0.0.1:9880/tts`。使用 API V2 和参考录音，录音文件路径必须能被服务读取。 [GPT-SoVITS API](https://github.com/RVC-Boss/GPT-SoVITS/blob/main/api_v2.py)
- **CosyVoice2** 默认地址是 `http://127.0.0.1:50000/inference_zero_shot`。使用加载 CosyVoice2-0.5B 的 FastAPI 服务，VA 会发送参考录音，并将返回的 24 kHz PCM 封装为 WAV 播放。 [CosyVoice FastAPI](https://github.com/QwenAudio/CosyVoice/blob/main/runtime/python/fastapi/server.py)

服务分块返回音频时，VA 会边接收边播放首段，后续段落在播放期间提前合成。GPT-SoVITS 使用 API V2 的分段 WAV 输出。CosyVoice2 使用 24 kHz 单声道 16 位 PCM。如果服务等整段生成后才发送数据，首次出声仍要等服务完成合成。

开启 Agent 回复朗读后，VA 可在收到 Codex 最终回答中的完整句子或 DeepSeek 的正文消息时提前合成首段。预合成仅用于 ZipVoice 和地址为 `127.0.0.1` 或 `[::1]` 的本机语音服务。VA 收到最终回复并核对朗读文本、参考音色和语音参数后才播放。远程语音服务仅在最终回复确认后收到文本。日志中的 `speech.first_playback` 记录从 VA 开始处理朗读任务到播放器启动的毫秒数，不包含 Agent 生成回复的时间。

CLI 和 MCP 可通过 `voice` 配置组设置 `gpt-sovits` 或 `cosyvoice2`，填写同名字段中的 `endpoint` 和 `referenceAudio`。也可用 `referenceText` 提供已知的录音原文。使用自定义地址时，朗读文本和参考原文会发送给该服务。GPT-SoVITS 请求包含参考录音的文件路径，CosyVoice2 的 HTTP 请求包含录音文件。

## 半身视角

「设置 → 角色视角」可选择全身或半身，重启会恢复上次视角。也可执行 `va view portrait` 或 `va view full`。

## 许可证

VA 源码采用 Apache License 2.0。第三方模型及其展示素材按各自的许可证使用。[Apache License 2.0 全文](LICENSE) · [模型授权与署名](assets/models/ATTRIBUTION.md)

## 感谢

感谢 LINUX DO 社区为开源项目提供交流与分享的空间。 [LINUX DO](https://linux.do/)

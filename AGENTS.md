# VA Agent 使用指南

VA 是运行在 macOS 和 Windows 上的 3D 桌面角色应用。Agent 可以通过本机 CLI 或 MCP 查询状态、控制角色、拍照和修改配置。通过 AstrBot 或 OpenClaw 接入时，机器人负责频道对话，VA 根据绑定目标展示回复和执行动作。

## 启动和检查

在仓库根目录执行以下命令。已把 `va` 加入 PATH 时，可用 `va` 代替 `./bin/va.js`。

```bash
./bin/va.js status --json
./bin/va.js start --json
./bin/va.js doctor --json
./bin/va.js model --json
./bin/va.js actions --supported --json
./bin/va.js prompt
```

新版安装包的 CLI 位于 macOS 的 `/Applications/VA.app/Contents/Resources/va` 或 Windows 解压目录中的 `VA-win32-x64\resources\va.cmd`。使用 `va doctor --json` 或 MCP `va_doctor` 检查当前接入、会话及最近交互阶段。

`start` 使用已有的打包应用。从源码开发时，先运行 `npm ci`，再运行 `make dev`。收到 `NOT_RUNNING` 时先启动 VA。若沙箱阻止访问本机 Unix socket，使用具备本机 IPC 权限的运行环境。

## 控制角色

先查询当前模型支持的动作和表情。动作静默执行。要说的话写进最终回复正文，用户明确指定台词时使用原话。

```bash
./bin/va.js perform --action wave --expression smile --json
./bin/va.js say "我在桌面上。" --json
./bin/va.js selfie --out /tmp/va-selfie.png --json
./bin/va.js model-check "/绝对路径/角色.vrm" --json
```

自拍使用新的输出路径，完成后使用返回的 PNG。用户只要照片时直接交付图片。向机器人频道发自拍时，使用已绑定频道的插件入口并核对目标。读取屏幕前先确认用户确实要求观察，再用 `va senses --json` 查询当前接入和权限状态。[自定义动作和回复协议](docs/agent-custom-actions.md)

用户明确要求用实体摄像头时，用 `./bin/va.js camera --out /tmp/va-camera.jpg --json` 拍照，用 `./bin/va.js camera --ask "照片里有什么？" --agent codex --json` 发起视觉问答。MCP 对应 `va_camera`，不传 `question` 时直接返回 JPEG。

## 连接 MCP 和 Skill

把 VA 启动为 stdio MCP 服务。将下例中的路径换成仓库的绝对路径，并按客户端要求放入其 MCP 配置。

```json
{
  "mcpServers": {
    "va-desktop": {
      "command": "node",
      "args": ["/绝对路径/VA/bin/va.js", "mcp"]
    }
  }
}
```

常用工具有 `va_status`、`va_actions`、`va_prompt`、`va_perform`、`va_selfie` 和 `va_config_list`。支持 Skill 的 Agent 可读取仓库里的 [va-desktop Skill](skills/va-desktop/SKILL.md)。

## 配置与会话

用户说「绑定VA」或要求绑定当前 Codex 会话时，直接运行 `./bin/va.js chat-bind-current --json`。新绑定替换原绑定，历史记录保留。确认结果返回 Codex 会话 ID 后，只在当前聊天回复「绑定成功。」

```bash
./bin/va.js config list --json
./bin/va.js config get character --json
./bin/va.js config run chat-sessions --json
```

主角色绑定一次。用 `va config run group-join '{"id":"小雪"}'` 添加跟随当前会话的角色，`group-status` 查询成员，`group-leave` 移出角色。纯共享会话用 `group-play` 播放台词。

主会话调度时先查 `va config run group-status --json`。仅在用户要求分配独立角色时用 `va config run group-assign '{"id":"ray","agent":{"provider":"claude","newSession":true}}'`。续接用 sessionId 替代 newSession。支持用 avatar.id 或 avatar.path 指定 3D 模型。已有分配直接复用。若受邀成员里有 agent，用 `va config run group-direct '{"orders":[{"role":"ray","instruction":"介绍一下你的建议"}]}'`。给独立角色填 instruction，共享角色填 text，按发言顺序排列。不要向主会话自身发请求或重复朗读结果。MCP 可直接用 `va_profile_list`、`va_group_status`、`va_group_join`、`va_group_assign`、`va_group_direct`、`va_group_play`、`va_group_stop`、`va_group_leave`。组队工具的顶层 `profile` 选主角色，配置和表演工具的顶层 `profile` 选目标角色。通过 `va_config_get` 读取成员的 `agent`，有 `groupHost` 时保留现有接入，`groupAgent.pending` 表示首次发言才创建子会话。

修改前读取当前配置，并只提交用户要求更新的字段。MCP 对应 `va_config_get`、`va_config_set` 和 `va_config_run`。统一角色 Prompt 在「桌面角色」的输入框里，可用 `config set character` 的 `prompt` 字段更新。

Windows 的智能体麦克风与豆包字幕共用 `voice.recognition`，包含 `engine`（`system` 或 `sensevoice`）、`python` 和 `modelDirectory`。先读取 `config get voice --json`，修改后用 `config run voice-recognition-status --json` 检查，或调用只读 MCP 工具 `va_voice_recognition_status`。检查不会采音。若返回 `ready: false`，先向用户说明缺少哪些模型或依赖，并提供 `setup.command` 安装命令、下载地址；下载安装后再次检查，不能直接声称可用或反复开启录音。设置保存在「语音 → 语音识别」，启用录音仍需用户明确要求。详细流程见 [VA Skill](skills/va-desktop/SKILL.md) 和 [Windows 说明](WIN.md#可选的-sensevoice-中文字幕)。

Windows 音乐检测使用 `voice.musicDetection`，先用 `config run music-detection-status --json` 检查 Python 和模型，缺失时展示安装命令。用户要求跟随音乐时再开启 `desktop.musicDance`。Windows 豆包字幕可选择 `audioSource: "doubao"` 或 `"system"`，需用户同意所选来源；旧版系统不支持进程采音时不得自动改为全系统混音。

`chat-sessions` 返回绑定记录及其 `ref`。可用 `chat-open-session` 打开记录、用 `chat-unbind-session` 解除绑定，或用 `chat-clear-sessions` 按 `ref` 或 `provider` 清理 VA 的记录。绑定和清理前核对会话所属的 Agent。AstrBot 和 OpenClaw 的部署、频道配对和 Docker 桥接见 [机器人接入指南](integrations/README.md)。

绑定 Antigravity 时，先用 `agy conversations list` 确认用户指定的 CLI 会话完整 ID。用 `va integration local` 和 `va chat-use antigravity` 选择接入，再用 `va chat-bind <完整ID>` 绑定。MCP 对应 `va_config_set` 的 `agent` 配置组和 `va_config_run` 的 `chat-bind`。发消息前退出终端中打开的同一会话。App 导入、文字和语音接入见 [Antigravity 接入指南](docs/sessions.zh-CN.md#接入-google-antigravity)。

## 开发与打包

- 制作或重建 VA 自有的 3D 角色时，使用本机混元 Hunyuan3D-2mv。先准备同尺度的正面、左侧、背面和右侧参考图，再分开生成头部与身体，用脚本清理网格、烘焙贴图、拼接、蒙皮并导出 VRM。制作流程不使用 Blender 或其他桌面建模软件。用 VA 渲染器检查四个方向及左右 45°，对照纯色材质判断碎面来自几何还是贴图。头部生成网格出现成片碎面时，调整参考图并重新生成整个头部。启用角色前实测挥手、带脚步的舞蹈、表情和口型。
- 新编舞步和调整现有动作时使用 JSON 配置。单个内置模型的舞蹈、手势和其他动作只改 `config/model-actions/` 下该模型的文件，使用 `shared`、`windows` 或 `windowsStride` 字段。通用默认值在 `config/action-presets.json` 和 `config/windows-motion.json`。本机覆盖仍写在 `performance.json` 的 `actions.<动作编号>.models.<modelKey>` 中，Windows 专属覆盖使用 `parameters.models`。用 `va model --json` 获取模型键，用 `va actions --reload --json` 重载本机配置。字段和示例见 [动作预设配置](docs/motion-presets.md)。
- 面向用户的修复应同时在 Windows 和 macOS 生效并分别验证。共用资产和逻辑优先复用。依赖操作系统 API 的实现可以分开，保持两端对应功能的行为一致。
- 修复 3D 模型时，优先把网格、贴图、材质、骨骼初始姿态和蒙皮权重等静态修正写进 VRM，并让 Windows 和 macOS 使用同一份资产。只有 VRM 无法表达所需结果时才增加加载适配，并记录适用范围和原因。依赖实时姿势、动作或音频的处理由播放器执行。
- `desktop/` 维护应用窗口、角色渲染、本地 Agent、会话绑定、语音和动作。CLI 在 `bin/va.js`，MCP 和配置校验在 `lib/`。
- `integrations/` 存放机器人插件和 Docker 桥接。先运行 `npm test` 检查改动，再使用实际需要的打包目标。
- `bash scripts/package.sh` 生成 DMG 和校验文件。`bash scripts/package.sh app` 只生成 macOS 应用。`bash scripts/package.sh integrations` 生成两种插件包。产物在本机 `dist/`。
- 运行配置位于 macOS 应用数据目录的 `VA Desktop` 下。`config/` 是初始配置模板。诊断时可查看启动目录下的 `logs/va.log`。提交代码时保留用户的本地配置、凭据、日志和生成产物在本机。

[代码结构与配置路径](docs/architecture.md) · [用户手册](README.zh-CN.md)

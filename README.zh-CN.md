<p align="center"><img src="docs/gallery/cover-portrait.png" width="180" alt="银蓝色卷发、系深蓝围巾的 VA 默认角色"></p>
<h1 align="center">VA · 桌面 3D 角色</h1>
<p align="center">简体中文 · <a href="README.md">English</a></p>

VA 是一款支持 macOS 和 Windows 的开源桌面应用。绑定 Codex、Claude Code 或 DeepSeek Harness 会话后，桌面上的 3D 角色会显示回复，也能读给你听。你可以用麦克风提问，让她挥手、跳舞或自拍。

[下载 VA](https://github.com/yincongcyincong/VA/releases/latest) · [下载模型](https://github.com/yincongcyincong/VA-models) · [绑定教程](https://www.bilibili.com/video/BV1Po1LzJE3d/) · [互动演示](https://www.bilibili.com/video/BV1Ao1LzJED7/)

## 快速使用

把提示词完整粘贴到要绑定的本机会话。Agent 会帮你安装并启动 VA、绑定会话、开启麦克风和回复朗读。使用 DeepSeek Harness 时请保留首行，VA 靠它识别会话。

<details>
<summary>展开并复制提示词</summary>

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

也可以手动安装和绑定，无需开启麦克风。

1. **安装并打开 VA**。在搭载 Apple 芯片的 Mac 上（macOS 13 及以上），打开 DMG，把 `VA.app` 拖到「应用程序」后启动。在 Windows x64 上，完整解压 ZIP，运行 `VA-win32-x64/VA.exe`。
2. **绑定会话**。打开「设置 → 智能体接入 → 本地 Agent」，选择客户端，点击「保存 Agent」。填入[会话 ID](docs/sessions.zh-CN.md#绑定并打开本地会话)，点击「绑定会话」。
3. **验证连接**。在原会话里发一句「你好」。如果角色旁没有显示回复，在「智能体接入」中点「检查连接」。

## 默认形象

角色转身或跳舞时，卷发、围巾和衣摆会随动作摆动。

<p align="center">
  <img src="docs/gallery/cover-avatar.png" width="246" alt="VA 默认 3D 角色的正面">
  <img src="docs/gallery/cover-avatar-back.png" width="246" alt="VA 默认 3D 角色的背面">
</p>

从 [VA Models](https://github.com/yincongcyincong/VA-models#downloads) 下载 VRM，在「设置 → 模型库 → 预览本机文件」中试用。运行 `va model default` 可换回[默认角色](assets/models/VA%20Cover.vrm)。

## 使用指南

| 想做什么 | 从这里开始 |
| --- | --- |
| 换角色、做动作 | [角色展示](docs/avatars.zh-CN.md#3d-角色展示) · [导入模型](docs/avatars.zh-CN.md#导入模型) · [自定义动作](docs/avatars.zh-CN.md#自定义动作) |
| 接入会话或机器人 | [本地会话](docs/sessions.zh-CN.md#绑定并打开本地会话) · [多角色互动](docs/sessions.zh-CN.md#多角色同屏与工作状态) · [豆包](docs/sessions.zh-CN.md#本机豆包客户端) · [OpenClaw 和 AstrBot](docs/sessions.zh-CN.md#openclaw-和-astrbot) |
| 设置声音和画面 | [音色与口型](docs/voice.zh-CN.md#语音和口型) · [系统字幕](docs/voice.zh-CN.md#系统音频字幕) · [屏幕与音乐](docs/voice.zh-CN.md#视觉-agent-与系统音乐) · [摄像头](docs/voice.zh-CN.md#摄像头拍照与问答) |
| 开发与调试 | [源码构建](docs/setup.zh-CN.md) · [CLI 与 MCP](docs/setup.zh-CN.md#命令行) · [Agent 指南](AGENTS.md) · [代码结构](docs/architecture.md) · [混元建模](docs/hunyuan3d-cover-notes.md) |

## 许可证

VA 源码采用 [Apache 2.0](LICENSE)。模型和预览图的许可见[模型署名](assets/models/ATTRIBUTION.md)。感谢 [LINUX DO](https://linux.do/) 社区。

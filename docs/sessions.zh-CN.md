# 连接会话与机器人

[VA 首页](../README.zh-CN.md) · [English](sessions.md)

[绑定本地会话](#绑定并打开本地会话) · [麦克风](#向本地-agent-说话) · [多角色](#多角色同屏与工作状态) · [豆包](#本机豆包客户端) · [OpenClaw 和 AstrBot](#openclaw-和-astrbot)

## 智能体接入

从「设置 → 智能体接入」或菜单栏「VA → 智能体接入…」打开，也可执行 `va chat`。VA 一次启用一种接入。选择「关闭」会暂停自动交互、屏幕观察和音乐跟随。

- **本地 Agent** 支持 Codex、Claude Code、DeepSeek Harness、OMP、Antigravity 或自定义 Agent。先选择 Agent 并保存工作目录，留空时使用 VA 启动目录。
- **豆包客户端** 绑定本机已登录的豆包文字对话，支持本机语音字幕和口型；Windows 使用独立助手。[客户端设置](#本机豆包客户端)
- **AstrBot / OpenClaw** 在 VA 保存目标频道，在机器人频道对话，VA 在角色旁展示回复。[安装与使用](#openclaw-和-astrbot)

## 绑定并打开本地会话

在加载了 [va-desktop Skill](../skills/va-desktop/SKILL.md) 的任一本机 Codex 会话里说「绑定VA」，Codex 会调用 `va chat-bind-current --json`。VA 自动找到当前会话的 ID 和工作目录，必要时启动应用。各本地 Agent 通过 CLI 或 MCP 发起绑定时，当前轮的绑定确认只在聊天里显示，下一轮起按原设置展示或朗读。MCP 客户端可用 `va_config_run` 的 `chat-bind-current` 并传入 `parameters.id`。

每次绑定只监听当前会话。之前的会话留在历史记录中，随时可以重新绑定。

点「创建会话」会在已保存的工作目录打开所选 Agent，首条消息在 Agent 里输入。Codex 优先打开 ChatGPT 桌面端的新聊天，桌面端不可用时使用终端。Claude Code 在终端打开，并用预先生成的会话 ID 自动绑定。新开的 Codex、OMP 等会话可在发出首条消息后用完整会话 ID 绑定。Codex CLI 可从 `/status` 查看会话信息。Claude Code 已有会话的 ID 与 `claude --resume <会话ID>` 使用的相同。[Codex CLI 会话信息](https://developers.openai.com/blog/mastering-codex-remote-for-engineering) · [Claude Code 会话命令](https://code.claude.com/docs/zh-CN/commands)

安装了 DeepSeek Harness 桌面端时，VA 可以使用其中的 `dsh` 命令。「创建会话」会打开 DeepSeek Harness，工作区和新会话在其侧栏中选择。[DeepSeek Harness 桌面端](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.md)

要直接用 DeepSeek Harness 会话和桌面角色互动，在 VA 选择「智能体接入 → 本地 Agent → DeepSeek Harness」，绑定会话，然后点「同步角色能力」。首次配置后退出并重新打开 DeepSeek Harness。后续对话会读取 VA 中当前的角色名、人设和模型支持的动作。VA 会接收这条会话的新回复、显示字幕，并按回复触发动作。打开「自动朗读回复」后也会读出台词。[DeepSeek Harness Prompt 扩展机制](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/system-prompt.md)

会话绑定记录里的「打开并绑定」会切到对应的 DeepSeek Harness 会话，等客户端确认后再恢复 VA 的绑定。也可以通过 CLI 和 MCP 的配置操作 `chat-open-session` 使用同一功能。

OMP 的「打开并绑定」会在终端恢复该会话。VA 会同步 DeepSeek Harness 的会话标题，并跳过已归档会话。每条记录都可以移除，也可以清空当前 Agent 的记录。清理只影响 VA 的绑定，Agent 中的原会话仍可使用。

「会话绑定记录」按当前选中的 Agent 展示。新绑定的会话成为 VA 的当前发送目标；对已绑定的记录也可以点「设为发送目标」。VA 的主动发信和麦克风输入只发往这个目标，已绑定的其他会话仍会显示后续回复。「解除绑定」会停止监听指定会话并保留记录，重启 VA 会恢复仍绑定的会话。「打开并绑定」会恢复记录的工作目录，绑定并打开对应客户端。Codex 优先在桌面端打开原会话，Claude Code 在终端打开。Codex 原会话有写入锁时，可以在原窗口继续聊天。[桌面端会话链接](https://learn.chatgpt.com/docs/app/commands)

在已绑定的 Codex、Claude Code、DeepSeek Harness 或 OMP 原客户端聊天时，VA 会在主角色旁显示当前会话的新回复。开启「自动朗读回复」后，默认的「简短播报」只用当前音色读一句「Agent 名：回复首句」，完整内容留在会话里。在「会话回复朗读方式」选「完整朗读」可改回读整段回复。编辑器或终端在前台且最近 1 分钟内用过键盘或鼠标时不出声，只显示完整气泡并点头；在其他应用里时照常播报。Agent 等你审批或回答时，即使你正在打字也会提醒一次。其他应用正在使用麦克风，或 Zoom、Teams、腾讯会议、飞书、钉钉、Webex 在前台时，VA 只显示气泡，不出声也不做动作。VA 的角色 Prompt 会要求 Agent 在回复第一句写结果。开会静音、打字时静音、等待确认提醒和首句写结果都可以在「设置 → Agent 提醒」分别关闭，对应 `desktop` 配置的 `quietInMeetings`、`quietWhileFocused`、`announceWaiting` 和 `outcomeFirst`。用 `va chat` 或麦克风发送的消息，回复仍完整朗读。

![本地 Agent 的会话绑定记录](screenshots/local-agent.png)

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

MCP 客户端可用 `va_config_set` 的 `agent` 配置组传入 `{"mode":"local","localAgent":{"provider":"antigravity"}}`，再用 `va_config_run` 的 `chat-bind` 传入 `{"id":"完整会话 ID"}`。如果希望在 Antigravity App 的原对话中直接让角色做动作，可以在 App 里注册 VA 的 [MCP 服务](../AGENTS.md#连接-mcp-和-skill) 并调用 `va_perform`。[Google MCP 配置](https://antigravity.google/docs/mcp)

### 角色 Prompt

在「设置 → 桌面角色 → 角色 Prompt」的输入框编辑角色背景、说话方式和动作命令。默认内容包含 `va actions --supported --json`、`va act wave`、`va act pose-heart` 以及舞步、表情和自拍示例。`{{actionCommands}}` 会根据当前模型和动作配置展开命令清单。Prompt 随桌面设置保存到 `~/Library/Application Support/VA Desktop/settings.json`，旧版配置中的人设和接入指令会在升级时合并到这个输入框。

VA 在发送时自动加入多角色规则，不改写输入框里的人设。共用会话时，以本轮指定的角色和编号为准，各角色保留自己的性格和说话方式。例如对小蝶说「你觉得羚羚羊怎么样」，只有小蝶回答。明确说「小蝶和羚羚羊一起打招呼」时，Agent 才可以分别控制这两个角色。

用 `va config set character '{"prompt":"…"}'` 或 MCP 的 `va_config_set` 更新同一个输入框。运行 `va prompt` 可查看发送给本地 Agent 的完整版，`va prompt --voice` 输出豆包和机器人频道的版本。已绑定豆包客户端时，可点「同步角色能力」更新当前会话。OpenClaw 的同步仍通过插件选项 `workspacePrompt` 开启。[Prompt 与动作配置](agent-custom-actions.md#对话如何触发动作)

接入配置保存在 `~/Library/Application Support/VA Desktop/agent.json`。命令行可用 `va integration [off|local|doubao-client|astrbot|openclaw]` 切换。自定义 Agent 在 `localAgent.custom.command` 填可执行文件的绝对路径，`args` 填参数。VA 通过 stdin 传入一行 JSON，其中包含 `message`、`prompt` 和 `sessionId`。适配器通过 stdout 返回带 `reply` 和 `sessionId` 的 JSON。屏幕观察请求的 `sessionId` 为 `null`，图片作为 `image.mime` 和 Base64 格式的 `image.data` 传入。

### 向本地 Agent 说话

在「设置 → 智能体接入 → 本地 Agent」选择 Agent 并绑定会话，然后在「向 Agent 说话」点「开始监听」。Mac 需要 macOS 26、麦克风权限以及所选语言的本机识别资源。在「设置 → 语音 → Agent 麦克风」选择简体中文或 English (US)。切换后再点「开始监听」，首次使用新语言时系统可能下载识别资源。CLI 可以执行 `va config set voice '{"agentMicLanguage":"en-US"}' --json`，MCP 对应 `va_config_set` 的 `voice` 配置组。[Apple Speech](https://developer.apple.com/documentation/speech)

Windows 在「设置 → 语音 → 语音识别」选择 Windows 系统识别或 SenseVoice，以及识别语言。所选语言用于 Agent 麦克风和豆包字幕，切换后重新开启监听。使用系统识别时按需安装 Windows 对应语言的语音识别组件，并在麦克风隐私设置中允许桌面应用访问。使用 SenseVoice 时先运行 `va config run voice-recognition-status --json` 检查识别环境。监听状态会显示实际识别语言。[Windows 语音识别与 SenseVoice](../WIN.md#可选的-sensevoice-中文字幕)

在「智能体接入 → 本地 Agent → 向 Agent 说话」勾选「叫角色名字后才发送」，再点「开始监听」。说「小雪，帮我看看测试结果」，Agent 只收到「帮我看看测试结果」。也可以只叫「小雪」，看到「请说指令」后在 8 秒内补充一句。发送后重新等待名字。修改名字或开关后需重新开始监听。

名字唤醒在本机匹配句首的角色名。可以直接说「小蝶，帮我看看今天的天气」，也可以先叫「小蝶」，在 8 秒内再说指令。多人点名时支持同音同调，也允许一个音节出现平翘舌或前后鼻音的差别。多角色共用主角色的麦克风，请选读音不同的名字。未匹配的话不会发给 Agent。同组角色发言时，支持插话的设备可以直接叫名字提出新问题，上一轮整组停讲。CLI 可用 `va --profile 小雪 config set voice '{"wakeByName":true}'` 设置，开启监听仍是独立操作。默认关闭名字唤醒时，VA 将识别完成的文字自动发到当前绑定的会话。开启「自动朗读回复」后，看到「VA 正在说话，可以直接开口打断」时，插话会停止当前角色的朗读，丢弃剩余分句和排队语音。上一轮语音提问的回复即使稍后才返回，也不会补读。普通单人对话中，Agent 已经开始的任务和角色动作会继续。VA 使用回声消除来减少把自身朗读识别成输入的情况。设备无法启用回声消除时，朗读结束后会恢复监听。

macOS 的可插话模式检测到约 720 毫秒的连续静音时，会请求本机识别器提前输出最终转写。运行 `va config run agent-voice-status --json`，或用 MCP 的 `va_config_run` 调用 `agent-voice-status`，可查看当前设备是否可以插话（`canInterrupt`）以及是否正在处理插话（`interrupting`）。

识别服务在监听中意外中断时，VA 会保留会话和唤醒设置，自动重试，重试间隔最长 30 秒。恢复后可以继续插话。如果设备暂时无法消除回声，VA 会先切到轮流说话，30 秒后在下一次切换话轮时重试可插话模式。手动停止监听会取消重试。

DeepSeek Harness 桌面桥接短暂断开时，VA 会在发送前重试连接 3 次。仍未连上时，麦克风保持开启，下一句话会重新连接。VA 不会重发已经写入桥接的消息。首次使用或升级后若仍提示桥接不可用，点「同步角色能力」，再退出并重新打开 DeepSeek Harness。macOS 的 `standard` 会话沿用桌面客户端的权限和审批设置。

监听默认关闭，退出 VA 或变更 Agent、会话绑定时会停止。也可以在设置页点「停止监听」，或从 VA 菜单栏点「停止 Agent 语音输入」。

## 多角色同屏与工作状态

在「设置 → 智能体接入 → 本地 Agent」给主角色绑定一个会话。在「多角色互动」下拉选择已有角色，或选「新建角色」并填入角色编号，点「添加到当前会话」。需要换模型或音色时点「打开角色设置」。

原角色使用 `default`，原有配置保留。其他角色的配置在应用数据目录的 `VA Desktop/profiles/role-<编号>/` 下。编号区分于显示名，英文字母会转成小写。为角色取读音容易区分的名字。每个角色单独保存模型、位置、音色和人设。

**点名和追问**。自动模式下，关闭名字唤醒后，麦克风收到的第一个普通问题由主角色回答。说「乐迪，你会飞吗？」再问「那你能飞多高？」，两句都由乐迪回答。每次追问会重新计时。两分钟内没有继续提问、进入群聊或剧场、停止监听后，再问普通问题就回到主角色。开启「叫角色名字后才发送」时，每次仍需先叫名字。

要换人回答，可以直接说「杜兵，你好」或「你让杜兵回答一下」。杜兵警员也能识别「杜冰」「杜宾」「杜斌」，零羚羊可以叫「羚羊」。简称有歧义时请用全名。「我喜欢杜兵」这样的普通提及不会切换角色。

**管理指令由主 Agent 处理。** 正在和乐迪聊天时，说「打开设置」或「乐迪，把你的音量调低一点」，VA 会把请求交给主会话。两分钟内再问「那你能飞多高」，如果乐迪还在原队伍，仍由乐迪回答。管理指令不会延长追问时间。切换队伍时，主 Agent 会收到先确认新队就绪、最后退出旧主角色的指示。实际操作需要主 Agent 能调用 VA 的 MCP 工具或 CLI。

小蝶是主角色时，只开小蝶的麦克风和自动朗读。把羚羚羊加入后，说「羚羚羊，讲个故事」，就由羚羚羊用自己的音色回答。也可以先叫名字，再在 8 秒内说出请求。

```bash
va config run group-join '{"id":"小雪"}' --json
va --profile 小雪 settings
va --profile 小雪 status --json
va --profile 小雪 act wave
va config run profile-list --json
va --profile 小雪 quit
```

工作状态提示默认关闭，已有角色保留各自保存的设置。在「设置 → Agent 提醒 → 工作状态」中开启后，VA 会在角色名旁显示 Codex、Claude Code、DeepSeek Harness 和 OMP 的会话进度，例如查阅文件、运行测试和任务完成。点带箭头的提示可尝试打开对应会话。只有客户端记录了等待输入事件时才会显示「等你确认」，请在原客户端审批。其他 Agent 由 VA 发起请求时可显示开始和结束状态。提示不展示工具参数，状态动作会让位给正常表演和朗读。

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

接入 [VA Skill](../skills/va-desktop/SKILL.md) 或 MCP 后，可以直接把下面这段话发给已绑定的主会话。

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

## 本机豆包客户端

![豆包客户端的对话绑定、角色能力同步和通话字幕选项](screenshots/doubao-client.png)

Windows：在豆包客户端登录并打开一条有聊天记录的对话，进入 VA「智能体接入 → 豆包客户端」点击「绑定当前对话」。支持读取新回复、使用 VA 当前音色朗读、从 VA 发文字及同步角色能力，也可调用豆包自己的朗读按钮。请保持绑定对话打开；输入框存在其他草稿或切换到另一条对话时会拒绝发送。Windows 构建会编译并携带独立的 .NET 客户端与字幕助手。

Windows 通话字幕（实验性）：先在豆包开始通话或朗读，再在 VA 勾选「允许采集默认扬声器的所有播放声音」并点「开始字幕」。此兼容实现会采集默认扬声器上的混合声音，包含其他应用，请暂停其他应用音频。需要 Windows 本机语音识别组件，优先使用中文；识别在本机进行，不保存录音。转写可能有同音错字，混合英文指令的准确度较差。字幕和口型跟随豆包原声，开启期间不再重复用 VA 音色朗读文字回复。切换输出设备后需要停止并重新开始。可选识别明确动作词；麦克风选项只处理本机动作请求，扬声器出声时抑制回声，建议戴耳机。下文的系统录音授权和 Apple 识别资源说明适用于 macOS。

Windows 可在「语音 → 语音识别」统一为智能体麦克风输入和豆包字幕选择本机 SenseVoice Small INT8，支持普通话和中英混说，使用语音活动检测按句显示字幕。[安装及引擎选择](../WIN.md#可选的-sensevoice-中文字幕)。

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

### 打电话和字幕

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
| ![OpenClaw 的目标频道、渠道、账号 ID 和会话 Key](screenshots/openclaw.png) | ![AstrBot 的目标频道和机器人回复朗读开关](screenshots/astrbot.png) |

同机运行时，Bot 与 VA 使用同一登录用户。远端 Bot 可通过 SSH 调用 VA。Docker 插件通过各自的共享目录与运行中的 VA 通信。两个 Bot 共用一个 Telegram token 时，每次只开启一个 Telegram 适配器。[Docker 配置与迁移](../integrations/README.md#docker)

OpenClaw 按频道的配对或访问策略授权，AstrBot 允许管理员或插件 `allowed_user_ids` 中的账号控制角色。配对后，授权账号可直接在频道输入以下命令。

| 发送 | 结果 |
| --- | --- |
| `/va selfie` 或 `/va selfie pose-heart smile` | 使用默认摆拍，或按动作编号和表情编号拍照。机器人只发回一张 780 × 1040 的透明 PNG。 |
| `/va act dance` 或 `/va act dance-arm-wave` | 桌面角色跳指定舞步。更多编号见[内置动作](setup.zh-CN.md#操作桌面角色)。 |
| `/va act wave` | 桌面角色静默挥手。 |
| `/va say 你好，很高兴见到你` | 桌面角色显示这句台词并朗读。 |

在 VA 配置的 OpenClaw 或 AstrBot 频道里，授权用户发「跳个舞吧」即可让 VA 表演。插件在机器人调用模型前处理这条请求。AstrBot 注册了 `va_desktop_selfie`，Agent 调用后会把照片发到当前频道。也可以用表中的命令直接自拍或选舞步。

绑定 Telegram 后，可以直接发「给我发张自拍」。AstrBot 和 OpenClaw 都会在调用模型前让 VA 拍照，把 PNG 作为唯一回复发回绑定的聊天。更新 Docker 中的机器人插件后，重启对应的容器让修改生效。

给 VA 单独配置了 OpenClaw 工作区时，可开启 `plugins.entries.va-desktop.config.workspacePrompt`。VA 会在绑定对话进入模型前，把共用 Prompt、当前角色名和动作清单同步到 `agents.defaults.workspace` 下 `SOUL.md` 的 VA 区块。`SOUL.md` 会用于该工作区的会话。AstrBot 会在授权账号的绑定对话里自动追加同样的 Prompt。机器人发出的「我来挥手」等回复会在 VA 上触发对应动作。[OpenClaw 工作区](https://docs.openclaw.ai/concepts/agent-workspace)

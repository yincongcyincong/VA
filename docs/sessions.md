# Connect sessions and bots

[VA home](../README.md) · [简体中文](sessions.zh-CN.md)

[Local sessions](#bind-and-open-a-local-session) · [Microphone](#talk-to-a-local-agent) · [Multiple avatars](#multiple-avatars-and-agent-activity) · [Doubao](#doubao-desktop-client) · [OpenClaw and AstrBot](#openclaw-and-astrbot)

## Agent modes

Open **Settings → Agent Integration** (设置 → 智能体接入) or run `va chat`. VA runs one integration at a time. Choosing **Off** pauses automatic interaction, screen observation, and music-follow.

- **Local Agent** supports Codex, Claude Code, DeepSeek Harness, OMP, Antigravity, and custom agents. The working directory defaults to VA's launch directory.
- **Doubao Client** connects to the signed-in desktop app for messages, on-device call captions, and lip sync. [Doubao setup](#doubao-desktop-client)
- **AstrBot and OpenClaw** display replies from a bound channel next to the avatar. [Plugin setup](#openclaw-and-astrbot)

## Bind and open a local session

In Codex, load the [va-desktop skill](../skills/va-desktop/SKILL.md) and ask to bind VA, or run `va chat-bind-current --json`. VA discovers the current session ID and working directory and launches the app if necessary. For MCP, use `va_config_run` with the `chat-bind-current` operation and provide the current session ID as `parameters.id` when needed. The binding confirmation stays in the chat. Subsequent replies follow the display and narration settings.

VA listens to one session at a time. Previous sessions remain in history for later use.

**New session** (创建会话) opens the selected agent with the saved working directory. Codex tries the ChatGPT desktop app first and falls back to a terminal. Claude Code opens in a terminal with a pre-generated session ID and binds automatically. For a new Codex or OMP session, you can send the first message and then bind by full ID. Codex CLI shows session information under `/status`. Claude Code uses the same ID for `claude --resume`. [Codex session information](https://developers.openai.com/blog/mastering-codex-remote-for-engineering) · [Claude Code commands (Chinese)](https://code.claude.com/docs/zh-CN/commands)

With DeepSeek Harness Desktop installed, **New session** opens the desktop app so you can choose a workspace and create a session. To connect it, choose **Local Agent → DeepSeek Harness**, bind the session, and click **Sync avatar capabilities** (同步角色能力). Restart DeepSeek Harness after the first sync. Subsequent chats receive the avatar's current name, prompt, and available actions. VA displays new replies and can narrate them and play actions. [DeepSeek Harness Desktop](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.md) · [Prompt extension mechanism](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/system-prompt.md)

Binding history is filtered by agent. **Open and link** (打开并绑定) restores the saved directory and opens the session. For DeepSeek Harness, VA waits for the app to acknowledge the session before restoring the binding. OMP resumes in a terminal. **Unlink** (解除绑定) stops listening and keeps the record. Clearing a record removes it only from VA. Active bindings resume when VA restarts. If the original Codex session has a write lock, keep chatting in the original window. [Codex desktop session links](https://learn.chatgpt.com/docs/app/commands)

![Local Agent session binding history](screenshots/local-agent.png)

```bash
va integration local
va chat-use codex
va chat-bind "$SESSION_ID" --json
va config run chat-sessions --json
va config run chat-open-session '{"ref":"replace-with-saved-ref","bind":true}'
va config run chat-restore-session '{"ref":"replace-with-saved-ref"}'
va config run chat-unbind-session '{"ref":"replace-with-saved-ref"}'
va config run chat-clear-sessions '{"provider":"omp"}'
va config run chat-create-session
va chat "Where did we leave off?" --speak
```

Replace `$SESSION_ID` with the session ID or set it in your shell. Use the `ref` returned by `chat-sessions` in the history commands.

### Connect Google Antigravity

1. Install the Antigravity CLI and run `agy` in a terminal to sign in. VA looks for the official install location. Set `agent.localAgent.antigravity.command` to the absolute path for a custom installation. [Google installation guide](https://antigravity.google/docs/getting-started/)
2. Select **Settings → Agent Integration → Local Agent → Antigravity** and save the working directory. **New session** opens `agy`. After the first message, close the session, run `agy conversations list --limit 0`, and link its full ID in VA. To continue a conversation from the Antigravity App, use `/resume` and the **Other** tab to import it, then link the resulting CLI copy. [Manage conversations](https://antigravity.google/docs/cli/conversations/) · [Import from the App](https://antigravity.google/docs/cli/commands/resume#importing-from-the-antigravity-app)
3. VA checks that `agy acp` can resume the conversation before changing the linked session. **Open in Terminal** opens a conversation separately. Close that session before using **Link again** or **Set as active session**. These operations are available through `chat-open-session` and `chat-restore-session`. [Antigravity ACP](https://antigravity.google/docs/cli/acp)
4. Send a message via `va chat` or use VA's microphone. VA includes the avatar prompt with each turn and uses the reply for captions, actions, and optional narration. This adapter handles text turns initiated by VA. [CLI input and output](https://antigravity.google/docs/cli/headless/)

```bash
va integration local
va chat-use antigravity
va chat-bind "<full conversation ID>"
va chat "Hi, wave at me" --speak
va doctor --json
```

To start and bind a new conversation directly from VA, select Antigravity and run `va config run chat-create-session '{"message":"Hello"}' --json`.

In an MCP client, set the `agent` section with `va_config_set` and the patch `{"mode":"local","localAgent":{"provider":"antigravity"}}`, then run `chat-bind` via `va_config_run` with the full `id`. To trigger avatar actions from the original App conversation, register [VA's MCP server](../AGENTS.md#连接-mcp-和-skill) in the App and call `va_perform`. [Google MCP configuration](https://antigravity.google/docs/mcp)

### Avatar prompt

Edit the role, speaking style, and action instructions in **Settings → Desktop Avatar → Avatar Prompt** (设置 → 桌面角色 → 角色 Prompt). `{{actionCommands}}` expands into the commands supported by the current model and action configuration. The prompt is stored in `~/Library/Application Support/VA Desktop/settings.json` on macOS. Upgrading VA merges legacy persona and integration instructions into this field.

VA adds shared-session rules when it builds the prompt and leaves your saved persona intact. The selected avatar keeps its own personality and speaking style. Ask Luna “What do you think of Ray?” and only Luna should answer. Ask “Luna and Ray, say hello together” and the agent may control both avatars.

Use `va config set character '{"prompt":"Your prompt"}'` or MCP's `va_config_set` to edit it. Run `va prompt` for the local-agent version or `va prompt --voice` for the Doubao and bot-channel version. In a bound Doubao chat, **Sync avatar capabilities** sends an updated prompt. OpenClaw uses the plugin's `workspacePrompt` setting. [How prompts trigger actions (Chinese)](agent-custom-actions.md#对话如何触发动作)

On macOS, integration settings are stored in `~/Library/Application Support/VA Desktop/agent.json`. Run `va integration` with `off`, `local`, `doubao-client`, `astrbot`, or `openclaw` to select a mode. For a custom agent, set `localAgent.custom.command` to the absolute executable path and pass arguments in `args`. VA sends one JSON line containing `message`, `prompt`, and `sessionId` on stdin. The adapter writes JSON with `reply` and `sessionId` to stdout. Screen observation requests use a null `sessionId` and include `image.mime` and Base64-encoded `image.data`.

### Talk to a local agent

Link a session and use **Talk to your agent → Start listening**. On Mac, use **Settings → Voice → Agent microphone** to select Simplified Chinese or English (US). This requires macOS 26, microphone permission, and Apple’s on-device speech resources for that language. Start listening again after changing languages. CLI and MCP can set `voice.agentMicLanguage` to `zh-CN` or `en-US`. If a DeepSeek Harness desktop `standard` session needs its bridge updated, sync avatar capabilities and restart DeepSeek Harness before enabling listening. [Apple Speech](https://developer.apple.com/documentation/speech)

On Windows, choose the system recognizer or SenseVoice and a language in **Settings → Voice → Speech Recognition**. This language applies to the agent microphone and Doubao captions. Restart listening after changing it. For system recognition, install the corresponding Windows speech component and allow desktop app access to the microphone. For SenseVoice, check readiness with `va config run voice-recognition-status --json`. Settings shows the active recognition language. [Windows recognition and SenseVoice setup (Chinese)](../WIN.md#可选的-sensevoice-中文字幕)

To require a name, open **Agent Integration → Local Agent → Talk to your agent**, select **Require the avatar name before sending**, and start listening. Say “Luna, run the tests” or say “Luna” and give one instruction within eight seconds. VA strips the name before sending and returns to waiting after one command. Restart listening after changing the name or the switch.

Say the name and request together, or say the name and follow up within eight seconds. VA checks the start of each local transcript and discards unmatched speech. For Chinese names of two or more characters, one character may differ if the Mandarin pronunciation and tone match. Choose distinct pronunciations for avatars listening together. Set the option with `va --profile luna config set voice '{"wakeByName":true}'`. This does not start recording. With the default setting, VA sends each finalized transcript to the current session. With reply narration enabled and echo cancellation available, speaking again stops the current avatar’s narration and discards its remaining sentences and queued audio. A late reply to the previous voice request will not be read aloud. In a solo conversation, agent tasks and avatar actions continue. If echo cancellation is unavailable, listening resumes after narration ends.

On macOS, when voice interruption is available, VA requests a final transcript after detecting roughly 720 ms of continuous silence. The `agent-voice-status` command reports whether interruption is available (`canInterrupt`) and whether one is in progress (`interrupting`). Listening is off by default. Stop it from Settings, the VA menu, or the CLI. Quitting VA or changing the selected agent or binding stops the listener.

```bash
va config run agent-voice-start --json
va config run agent-voice-status --json
va config run agent-voice-stop --json
```

If speech recognition stops unexpectedly, VA keeps the session and wake settings and retries with up to 30 seconds between attempts. Once recognition recovers, you can interrupt again. If echo cancellation fails, VA takes turns with you and tries to restore interruption at the next turn boundary after 30 seconds. Stopping the microphone cancels retries.

If VA loses the DeepSeek Harness desktop bridge before sending a message, it retries the connection three times. If the bridge stays offline, the microphone stays on and VA tries again with your next utterance. VA never resends a message it has already written to the bridge.

## Multiple avatars and agent activity

Link the host avatar to a session in **Settings → Agent Integration → Local Agent**. Under **Multi-avatar conversations**, select an existing avatar or choose **New avatar** and enter a profile ID. Click **Add to this session**. Use **Open avatar settings** to choose a model and voice.

The original profile is `default`. Other profiles use `VA Desktop/profiles/role-<id>/` under the application data directory. IDs are independent of display names and use lowercase English letters. Use names that sound distinct. Each avatar keeps its own model, position, voice and persona.

**Address one avatar.** With Luna as host, enable her microphone and read-aloud. Add Ray and say “Ray, tell me a story.” Ray answers in his own voice. You can also call his name and follow up within eight seconds.

```bash
va config run group-join '{"id":"luna"}' --json
va --profile luna settings
va --profile luna status --json
va --profile luna act wave
va config run profile-list --json
va --profile luna quit
```

Activity indicators are off by default. Existing avatars keep their saved settings. Turn on **Settings → Agent alerts → Activity indicators** to see progress beside the avatar name for Codex, Claude Code, DeepSeek Harness, and OMP. Click a badge with an arrow to open its session. **Needs input** depends on the client logging a request. Review and approve it in the original client. Other agents can show start and finish states for requests sent through VA. Activity gestures yield to speech and explicit actions.

With reply narration on, replies that arrive from a session's own client are announced briefly by default: VA reads one line with the agent name and the first sentence of the reply. Set **Session reply narration** to **Read in full** to hear whole replies. If an editor or terminal is in front and you used the keyboard or mouse in the last minute, VA shows the full reply as a bubble and nods instead of speaking. In other apps, it announces as usual. When an agent waits for your approval or answer, VA says so once, even while you are typing. While another app uses the microphone, or Zoom, Teams, Tencent Meeting, Lark, DingTalk or Webex is in front, VA shows bubbles only, without speech or gestures. The VA role prompt asks agents to state the outcome in the first sentence. Each of these rules can be turned off in **Settings → Agent alerts**, or with the `desktop` config fields `quietInMeetings`, `quietWhileFocused`, `announceWaiting` and `outcomeFirst`. Replies to messages sent through VA are read in full.

One `va mcp` server can manage multiple profiles. Use `va_profile_list` for profile IDs and `va_group_status` for group membership. For group tools, set the top-level `profile` to the host and `id` to the member you want to add or remove. For configuration, actions, speech and photos, set `profile` to the target avatar. Omit it to use the server’s startup profile, normally `default`. Call `va_config_get` with `{"profile":"ray","section":"agent"}` to see Ray’s host and child session. A profile with `groupHost` is managed by the host even when its standalone mode is `off`. Use `va_profile_open` with `{"id":"ray","settings":false}` to launch a saved avatar without opening settings.

If you already use the DeepSeek desktop plugin, sync the role again and restart DeepSeek Harness for profile-aware prompts.

### Group chat and theater

When the host switches sessions, the cast follows. Joining disables the avatar’s previous connection and preserves its history. Removing it leaves that connection off. Avatars already linked to the same session join automatically. Use **Follow this session** to let the host control future switches. The host can choose **Automatic**, **Group chat**, **Theater** or **Opt out**.

One microphone is enough. In Automatic mode with name wake-up off, the host answers the first unaddressed question. Say “Ray, can you fly?” and then “How high?” Ray answers both. Each follow-up restarts a two-minute window. If the window expires, you start a group chat or theater scene, or you stop listening, the next unaddressed question goes to the host. With name wake-up on, start each request with a name.

**The host agent handles management requests.** While talking to Ray, try “Open settings” or “Ray, change your voice to Amy.” Ray still answers “How high?” if the two-minute window is open and Ray is still in the same team. Management requests do not extend that window. When switching teams, VA asks the host agent to verify the new team is ready before closing the old host. The agent needs access to VA through MCP or the CLI to make changes.

To switch speakers, start with a name or say “Ask Ray to answer.” For Mandarin names, you can call 杜兵警员 by the shorter name 杜兵. The router also recognizes 杜冰, 杜宾 and 杜斌. Use the full name if two avatars share a nickname.

- “Ray, where should we go?” Only Ray replies.
- “Luna, what do you all think? Everyone gets a turn.” Group chat allows up to six lines.
- “Luna, ask Ray and Sam to act out a forest adventure.” Only Ray and Sam perform, with up to twelve lines.

When all avatars share one session, VA sends their personas and supported gestures to the host agent in one request. Each avatar takes its turn with its own bubble, expressions and gestures. Enable read-aloud on the host to hear each avatar’s own voice. **Stop conversation** cancels the remaining lines.

```bash
va config run group-status --json
va chat "Everyone, act out a forest adventure" --speak
va config run group-stop
```

Use `va_config_set` to change `desktop.groupMode` (`auto`, `group`, `theater` or `off`). MCP’s `va_config_run` supports `group-join`, `group-leave`, `group-status`, `group-chat`, `group-play` and `group-stop`. Inside an already bound session, use `group-play` to perform a script directly. Calling `group-chat` there would request another turn from the same session.

### Direct independent sessions from one host

In **Multi-avatar conversations**, select a profile and its 3D model. **Share host session** is the default. Choose **New independent session** to create a separate agent thread on its first speaking turn, or **Link existing child session** and enter its ID. Only the host needs microphone access. Use **Open saved profile** to reopen an avatar with its previous assignment.

```bash
va config run group-assign '{"id":"ray","agent":{"provider":"claude","newSession":true}}' --json
va config run group-assign '{"id":"luna","agent":{"provider":"codex","newSession":true}}' --json
va config run group-status --json
va config run group-direct '{"orders":[{"role":"ray","instruction":"Suggest a weekend hike"},{"role":"luna","instruction":"Point out one risk with that route"}]}' --json
```

Run the two assignments once. To resume a thread, replace `"newSession":true` with `"sessionId":"your-session-ID"`. Each independent avatar needs a different session. The optional `avatar.id` or `avatar.path` selects the 3D asset. Use `agent.model` for the language model on supported agents. Switching the host session preserves the independent threads.

The host can call `va_group_assign` and `va_group_direct` directly or use MCP `va_config_run` with `group-assign` and `group-direct`. Send up to 12 ordered entries. Use `instruction` for independent actors and `text` for shared ones. Each independent session receives its own task, persona and up to four previous lines from the round. The first avatar can start speaking while the next one writes a reply. Avatars can synthesize speech in parallel, but each waits for the previous speaker to finish in the specified order. Set `"speak":false` for bubbles only. VA checks microphone transcripts against current and recent spoken lines locally to filter echoes, including lines that span two speakers. With the microphone and echo cancellation enabled, say “stop” during group chat or theater, even with name wake-up enabled. You can also use `va_group_stop`. Stopping cancels the whole group’s pending speaking tasks and discards any remaining lines. Completed requests may remain in the agents’ histories.

With [VA Skill](../skills/va-desktop/SKILL.md) or MCP connected, try this in the linked host session.

> Check my VA profiles. Give ray a Claude session and luna a Codex session. Reuse matching sessions where available. Have ray suggest a weekend hike, then ask luna to point out one risk with that route. Read the replies in order using their own voices. Keep the microphone off.

| Task | MCP tools |
| --- | --- |
| List, open and close profiles | `va_profile_list`, `va_profile_open`, `va_profile_close` |
| Link a shared avatar, assign an independent session or remove a member | `va_group_join`, `va_group_assign`, `va_group_leave` |
| Check membership, send speaking tasks, play a script or stop | `va_group_status`, `va_group_direct`, `va_group_play`, `va_group_stop` |
| Inspect schemas, read and edit one avatar’s settings or run a configuration operation | `va_config_list`, `va_config_get`, `va_config_set`, `va_config_run` |

## Doubao desktop client

![Doubao desktop integration settings, binding, prompt sync, and call captions](screenshots/doubao-client.png)

Open a chat in the signed-in Doubao app. In **Settings → Agent Integration → Doubao Client** (设置 → 智能体接入 → 豆包客户端), choose **Bind Current Chat** (绑定当前对话). New replies appear next to the avatar. **Read Latest Reply with Doubao** calls Doubao's own playback control. To send the shared prompt, name, and action list to the chat, select **Sync avatar capabilities** or run `va chat-context`. VA also attaches the prompt to the first ordinary message it sends after binding.

On Windows, start with a chat that already has messages and keep the bound chat open. VA refuses to send if a different chat is selected or if the input box already contains another draft. The Windows build includes its own .NET client and captioning helpers. On macOS, grant VA Accessibility permission before binding or sending text. If delivery fails, reopen the bound chat and check the input box for drafts.

### Call captions on macOS

Grant permissions in **System Settings → Privacy & Security**.

| Feature | Permission | App |
| --- | --- | --- |
| Send text, sync the call prompt, read replies, and use Doubao's playback button | Accessibility | VA |
| Make calls or hold Space to talk | Microphone | Doubao |
| Caption Doubao's audio and drive the avatar's lip sync | Screen & System Audio Recording → System Audio Only | VA |
| Recognize spoken action requests during a call | Microphone | VA |

1. In Doubao, choose **More Skills → Call** (更多技能 → 打电话) and wait for the call to connect. If VA captions are already running, stop them first.
2. Back in VA, choose **Start Captions** (开始字幕). Captions appear in the desktop bubble and Settings when Doubao speaks. On first use, macOS may download Chinese speech recognition assets. [Apple SpeechAnalyzer](https://developer.apple.com/documentation/speech/speechanalyzer)
3. To trigger actions with your own voice, enable **Recognize Spoken Action Requests** (识别麦克风里的动作请求) and grant microphone permission to VA before starting captions.

VA uses Core Audio to capture Doubao's playback and transcribes it locally. Its playback levels drive lip sync and speaking gestures. Captions remain active while Settings is closed. Stopping captions, changing integration modes, or quitting VA releases audio capture. Use Doubao's read-aloud button to test the caption feed. If the state stays on waiting for audio, open the system recording permissions from the VA caption settings.

If **Let the Local Model Choose Actions** is enabled, VA checks finalized captions using Apple Intelligence when available, or macOS Chinese sentence embeddings. The active method appears in Settings. [Apple on-device language model](https://developer.apple.com/documentation/foundationmodels/systemlanguagemodel)

### Call captions on Windows

Select the audio source before starting. Supported Windows versions can capture the Doubao process tree. **Default Speaker Mix** also includes other apps and requires explicit consent. Old versions that lack process-level capture require an explicit choice of speaker mix. VA shows captions and lip sync from Doubao's playback and transcribes locally using the selected Windows or SenseVoice engine. Capture stops when you stop captions or change modes. Restart captions after changing the output device. [Windows capture sources and SenseVoice setup (Chinese)](../WIN.md)

On both platforms, starting captions attempts to send a call-specific prompt listing available gestures, expressions, and dance moves to the Doubao text chat. macOS uses the open chat, and Windows prefers the bound chat. If the call hides the text box, return to the chat and select **Sync Call Prompt** (同步通话提示词), or copy it using **Copy Call Prompt** (复制通话提示词). The Doubao app controls whether the call inherits the text chat's history.

## OpenClaw and AstrBot

Choose OpenClaw or AstrBot under **Settings → Agent Integration**. VA displays replies from the bound channel. Enable **Read Bot Replies Aloud** (朗读机器人回复) for narration and lip sync. Each bot continues to use its own language model.

Build the plugin packages from the repository root.

```bash
bash scripts/package.sh integrations
```

### Install the OpenClaw plugin

From the VA repository in the gateway's environment, link the source directory. You can also pass `dist/integrations/openclaw-va-desktop-<version>.tgz` to `openclaw plugins install`. [OpenClaw plugin installation](https://docs.openclaw.ai/cli/plugins/install)

```bash
openclaw plugins install --link "$PWD/integrations/openclaw"
```

The plugin ID is `va-desktop`. Set its `command` array to a VA CLI command the gateway can run, such as `["va"]` on the same machine. From an authorized account, send `/va route` in the target channel and enter the returned `channel`, `target`, `accountId`, and `sessionKey` in VA.

### Install the AstrBot plugin

Upload `dist/integrations/astrbot_plugin_va.zip` from **Plugins → Install Plugin → Install from File** in the AstrBot dashboard. Set the plugin's `command` to a VA command the bot can run. From an authorized account, send `/va route` in the destination channel and enter the returned UMO in VA's **Target Channel** field. [AstrBot plugin installation](https://docs.astrbot.app/use/plugin.html)

| OpenClaw channel settings | AstrBot channel settings |
| --- | --- |
| ![OpenClaw target, channel, account ID, and session key](screenshots/openclaw.png) | ![AstrBot target channel and reply narration](screenshots/astrbot.png) |

Run a local bot as the same user as VA. Remote bots can use SSH. Docker users can mount a private folder for each bot and set OpenClaw's `bridgeDirectory` or AstrBot's `bridge_directory` to `/va-bridge`. VA Desktop handles requests while running. Enable only one Telegram adapter per token. [Docker setup and migration](../integrations/README.md#docker)

OpenClaw uses its channel pairing and access policy. AstrBot allows administrators and users in `allowed_user_ids`. Authorized users can send these commands in the bound channel.

| Send | Result |
| --- | --- |
| `/va selfie` or `/va selfie pose-heart smile` | Return one transparent 780 × 1040 PNG using the default pose or the specified action and expression |
| `/va act dance` or `/va act dance-arm-wave` | Perform the chosen dance |
| `/va act wave` | Wave |
| `/va say Hello from VA!` | Display and read the line aloud |

AstrBot's `va_desktop_selfie` tool posts the PNG in the current channel. In bound Telegram chats, both plugins can handle a supported selfie request before calling the language model and send only the image. Example requests include `给我发张自拍` and `跳个舞吧`.

For a dedicated OpenClaw workspace, enable `plugins.entries.va-desktop.config.workspacePrompt` to sync the avatar name, prompt, and action list into the VA section of `SOUL.md` in `agents.defaults.workspace`. This applies to sessions in that workspace. AstrBot adds the same prompt to conversations from authorized accounts in bound channels. Supported action statements from bots trigger gestures in VA. [OpenClaw workspaces](https://docs.openclaw.ai/concepts/agent-workspace)

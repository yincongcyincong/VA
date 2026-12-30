<p align="center"><img src="docs/gallery/cover-portrait.png" width="180" alt="The VA avatar with silver-blue curls and a navy scarf"></p>
<h1 align="center">VA · 3D Desktop Avatar</h1>
<p align="center">English · <a href="README.zh-CN.md">简体中文</a></p>

VA is an open-source 3D desktop avatar for macOS and Windows. Link a Codex, Claude Code, or DeepSeek Harness session to see replies beside the avatar. Talk through your microphone, hear replies aloud, or ask the avatar to wave, dance, or take a selfie.

[Download VA](https://github.com/yincongcyincong/VA/releases/latest) · [Get models](https://github.com/yincongcyincong/VA-models) · [Setup video](https://www.youtube.com/watch?v=C6scnz5TfQU) · [Voice and dance demo](https://www.youtube.com/watch?v=6YpKB0cYg4s)

## Quick start

Paste the full prompt into the local session you want to connect. It asks the agent to install and start VA, link the session, and enable microphone input and spoken replies. VA uses the first line to identify your DeepSeek Harness session.

<details>
<summary>Show the prompt to copy</summary>

```text
VA 快速使用

Start VA on this computer, bind it to the session in which you are replying, and enable microphone input and reply narration. Run the commands and verify the results.

1. If VA is missing, download the appropriate installer from https://github.com/yincongcyincong/VA/releases/latest and verify it against SHA256SUMS.txt. On an Apple silicon Mac, drag VA.app from the DMG into Applications and open it. On Windows x64, extract the entire ZIP and run VA.exe. Confirm that VA is ready.
2. Use the bundled VA CLI at /Applications/VA.app/Contents/Resources/va on macOS or VA-win32-x64\resources\va.cmd after extracting the Windows ZIP. Use its quoted full path instead of va below, with & in PowerShell. Run va start --json and va doctor --json. If an older package lacks the launcher, clone https://github.com/yincongcyincong/VA.git into a separate directory, run npm ci with Node.js 24 or newer, and use node <VA repo>/bin/va.js. If the older desktop does not support doctor, use va status --json.
3. Bind the session using the current client, then run va chat-status --json to verify provider and sessionId.
   - Codex: run va chat-bind-current --json.
   - Claude Code: read CLAUDE_CODE_SESSION_ID from Bash or PowerShell in the current session. If it is empty or you cannot verify that it belongs to this chat, ask me for the local Claude Code session UUID. Once the ID and working directory are known, run va config set agent '{"mode":"local","localAgent":{"provider":"claude","cwd":"<absolute working directory of this Claude session>"}}' --json with the actual directory. Then run va chat-bind <session UUID> --json.
   - DeepSeek Harness: run va chat-bind-current --provider deepseekharness --json. If VA cannot uniquely identify the session, ask for the current session ID and rerun with --id <session ID>.
   If VA returns VA_UPDATE_REQUIRED, build the main branch with bash scripts/package.sh app on macOS or npm run build:win on Windows. Close the old app, launch the new build, and retry.
4. Enable reply narration with va config set agent '{"localAgent":{"speakReplies":true}}' --json, using the configured voice. On macOS, if a DeepSeek Harness desktop session needs the VA bridge, run va config run deepseek-install-role --json. If it returns restart: true, ask me to reopen DeepSeek Harness and continue in this session.
5. Enable microphone input. macOS requires macOS 26 and microphone permission for VA. On Windows, run va config run voice-recognition-status --json to check that speech recognition is ready. Report any permissions or offline speech components I need to enable or install. When ready, run va config run agent-voice-start --json and then va config run agent-voice-status --json to confirm that VA is listening for the current session.
6. Reply in this chat with "VA is connected. Microphone input and reply narration are on." Send the confirmation as text only.
```

</details>

You can also set up VA manually without enabling the microphone.

1. **Install and open VA.** On an Apple silicon Mac running macOS 13 or later, open the DMG and drag `VA.app` to Applications. Open the app. On Windows x64, extract the entire ZIP and run `VA-win32-x64/VA.exe`.
2. **Link a session.** Open **Settings → Agent Integration → Local Agent**. Choose your client and select **Save agent settings**. Enter the [session ID](docs/sessions.md#bind-and-open-a-local-session) and select **Link session**.
3. **Send a message.** Type "Hello" in the original chat. The reply appears beside the avatar. If it doesn't, select **Check connection** under **Agent Integration**.

## Default avatar

The avatar's curls, scarf, and coat hem sway as she turns or dances.

<p align="center">
  <img src="docs/gallery/cover-avatar.png" width="246" alt="Front view of the default VA avatar">
  <img src="docs/gallery/cover-avatar-back.png" width="246" alt="Back view of the default VA avatar">
</p>

Download a VRM from [VA Models](https://github.com/yincongcyincong/VA-models#downloads). Open **Settings → Model Library → Preview local file** to try it. Run `va model default` to restore the [default avatar](assets/models/VA%20Cover.vrm).

## Guides

| Task | Guide |
| --- | --- |
| Change the avatar | [Gallery](docs/avatars.md#3d-avatar-gallery) · [Import a model](docs/avatars.md#import-a-model) · [Custom actions](docs/avatars.md#custom-actions-and-expressions) |
| Connect agents and bots | [Local sessions](docs/sessions.md#bind-and-open-a-local-session) · [Multiple avatars](docs/sessions.md#multiple-avatars-and-agent-activity) · [Doubao](docs/sessions.md#doubao-desktop-client) · [OpenClaw and AstrBot](docs/sessions.md#openclaw-and-astrbot) |
| Set up audio and video | [Voices and lip sync](docs/voice.md#voice-and-lip-sync) · [System captions](docs/voice.md#system-audio-captions) · [Screen and music](docs/voice.md#screen-observation-and-system-music) · [Camera](docs/voice.md#camera-photos-and-questions) |
| Develop and debug | [Build from source](docs/setup.md) · [CLI and MCP](docs/setup.md#cli-and-mcp) · [Agent guide](AGENTS.md) · [Architecture](docs/architecture.md) · [Hunyuan modeling](docs/hunyuan3d-cover-notes.md) (Chinese) |

## License

VA source code uses the [Apache 2.0 license](LICENSE). See [model credits](assets/models/ATTRIBUTION.md) for model and preview licenses. Thanks to the [LINUX DO](https://linux.do/) community.

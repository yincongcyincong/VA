# Installation, development, and CLI

[VA home](../README.md) · [简体中文](setup.zh-CN.md)

[Install and build](#installation) · [Tests and logs](#tests-and-logs) · [Configuration](#cli-and-mcp) · [Built-in actions](#control-the-avatar) · [MCP setup](#connect-an-agent-or-bot-over-cli-or-mcp)

## Installation

This guide follows the `main` branch. For features in a specific download, see its release notes. [All releases](https://github.com/yincongcyincong/VA/releases)

- **macOS.** On Apple silicon with macOS 13 or newer, open the DMG and drag `VA.app` into Applications. Doubao live captions require macOS 26 and on-device Chinese speech recognition.
- **Windows.** Extract the entire Windows x64 portable ZIP and run `VA-win32-x64/VA.exe`. Keep the bundled files alongside the executable.

[Download VA from GitHub Releases](https://github.com/yincongcyincong/VA/releases/latest)

To run or build from source, install Node.js 22.12 or newer and run `npm ci` in the repository. Building the Swift helpers and DMG requires a Mac with the target architecture, Xcode Command Line Tools, and the macOS 26 SDK.

| Task | Command | Output |
| --- | --- | --- |
| Run from source on macOS | `make dev` | Builds the Swift helpers and launches VA |
| Package the macOS app | `bash scripts/package.sh app` | `dist/VA-darwin-<arch>/VA.app` |
| Build a macOS installer | `bash scripts/package.sh dmg` | A DMG and `SHA256SUMS.txt` under `dist/` |
| Package both bot plugins | `bash scripts/package.sh integrations` | An AstrBot ZIP and OpenClaw TGZ under `dist/integrations/` |
| Build for Windows | `npm run build:win` | `VA.exe` and its runtime files under `dist/VA-win32-<arch>/` |

Run `npm run build:win -- --arch=x64` or `npm run build:win -- --arch=arm64` to select a Windows build target. Windows narration uses installed SAPI voices. [Windows feature notes and testing (Chinese)](../WIN.md)

On macOS, `bash scripts/package.sh` builds a DMG by default and installs project dependencies if needed. Set `ELECTRON_ZIP_DIR` to a directory containing a cached Electron ZIP if you have one. The Swift helpers provide the Doubao desktop bridge, captioning, and system audio detection.

Use `node bin/va.js start` or `make run` to launch an existing local build. Select **Quit VA** (退出 VA) in Settings or run `make stop` to exit. On macOS, link the CLI into a directory on your PATH if you want the examples below to work from any directory.

```bash
mkdir -p ~/.local/bin
ln -s "$PWD/bin/va.js" ~/.local/bin/va
```

### Tests and logs

Run `npm test` or `make test`. The tests use temporary settings, mock screenshots, and mock agents. With Node.js 26, use `npm run test:coverage` to include JavaScript files that the tests never load.

Run `npm run test:desktop` in a macOS 26 desktop session to test upgrades and session binding with temporary settings and mocked microphone input. Set `VA_TEST_ASAR` to a packaged `app.asar` to test the packaged code and model catalog.

Runtime logs go to `logs/va.log` under the launch directory. `va start` uses the working directory of the command. If the working directory is a filesystem root, the packaged app uses the directory containing the app. Avatars opened from VA inherit this directory. Use the `profile` field to identify each avatar.

If VA cannot write a log entry there, it writes that entry and subsequent entries to `~/Library/Application Support/VA Desktop/logs/va.log` on macOS or `%APPDATA%\VA Desktop\logs\va.log` on Windows.

The log stores one JSON event per line and rotates at about 2 MiB to `logs/va.log.1`. Events record status and error codes instead of chat text, screenshots, audio recordings, or API keys.

## CLI and MCP

Run `va config list --json` for available configuration groups, operations, schemas, and examples. While VA is running, use `get` to inspect settings, `set` to merge changes, and `run` for operations such as importing models or binding sessions. Reading voice or integration configuration shows whether secrets are set.

Use **Settings → Agent Integration → Connection diagnostics**, `va doctor --json`, or the MCP tool `va_doctor` to inspect the selected integration, session, microphone and speech setup, and recent interaction stages. The check runs without recording audio or sending a message.

| Group | Settings |
| --- | --- |
| `desktop` | Theme, speaking style, scale, view, position, click-through, screen observation, and music-follow |
| `character` | Display name, character prompt, and default dialogue |
| `actions` | Actions and expressions by ID. Use `null` to clear a specific override |
| `voice` | System voices, ZipVoice, GPT-SoVITS, CosyVoice2, and reference recordings |
| `model-voice` | Inspect, set, or clear a model-specific voice |
| `agent` | Integration mode, local agent command, bot routes, and Doubao caption settings |
| `model` | Load a file or catalog ID. Set the path to `null` to restore the default |

```bash
va status --json
va config get desktop --json
va config set desktop '{"view":"portrait","scale":55,"screenInterval":30}' --json
va config set desktop '{"windowPosition":{"x":100,"y":200}}' --json
va config set desktop '{"windowPosition":null}' --json
va config set agent '{"mode":"local","localAgent":{"provider":"claude"}}' --json
va config run system-voices --json
va config run model-library --json
va config run model-preview '{"id":"va-cover"}' --json
va config set model '{"id":"va-cover"}' --json
va config run permissions-status --json
va config run permissions-open '{"kind":"microphone"}' --json
```

Pass JSON containing secrets through `--stdin` or `--file`. For MCP, use `va_config_list`, `va_config_get`, `va_config_set`, and `va_config_run` with the same groups. On macOS, window positions use global desktop coordinates and allow negative values for secondary displays. `permissions-open` accepts `screen`, `microphone`, `camera`, or `accessibility` and opens the corresponding system settings. For OpenClaw and AstrBot, set channel routing in VA via `agent.channels` and manage bot credentials in the bot service.

### Control the avatar

```bash
va actions --supported --json
va wave
va act dance-side
va actions --category speech --supported
va say 'Hello from the desktop!'
va express smile
va perform --action wave --expression smile
va view portrait
va photo --out /tmp/va-photo.png --clipboard --json
va selfie --action pose-heart --expression smile --out /tmp/va-selfie.png --json
va stop
```

`va act` accepts the action ID or the configured display label. The app displays available actions under **Settings → Actions** (设置 → 动作). Reload edits to `performance.json` with `va actions --reload --supported`. Use `va actions --supported` to see what the current model can play.

| Category | Built-in actions |
| --- | --- |
| Dance | `dance-side`, `dance-spin`, `dance-bounce`, `dance-sway`, `dance-arm-wave`, `dance-twist`, `dance-step-touch`, `dance-knee-lift`, `dance-front-back` |
| Speech | `talk-natural`, `talk-lively`, `talk-thoughtful` |
| Greeting | `wave`, `nod`, `bow` |
| Emotion | `happy`, `angry`, `sad` |
| Interaction | `laugh`, `pet`, `kiss` |
| Pose | `pose`, `pose-heart`, `pose-hero` |
| Idle | `idle`, `idle-look`, `idle-shift` |

Ask the bound agent to dance, choose a dance in the menu, or call an action by ID. Requests with no specific dance rotate through supported routines. `va act dance` plays the classic routine. Side step and arm swing, alternating knee lifts, and forward and back taps use the model's thigh, knee, and ankle bones to keep the supporting foot planted. Switch to `va view full` to see the footwork.

`va act`, `va express`, `va say`, and `va perform` return a job ID by default. Use `--wait` on the CLI or `wait: true` with MCP to wait for completion. Actions and narration can run together. A second task of the same kind can return `BUSY`. `va stop` interrupts the current performance. Stopping narration in the UI leaves the motion playing.

`va photo` captures a transparent PNG from the current view. `va selfie` poses the avatar and captures a 780 × 1040 transparent PNG, with optional action and expression IDs. You can take a selfie while the avatar is hidden, and the CLI can launch VA for a selfie if needed. Use a fresh path for each capture. The command returns the absolute filename, and `--clipboard` also copies the image to the clipboard.

### Connect an agent or bot over CLI or MCP

- Agents that support Agent Skills can load [va-desktop](../skills/va-desktop/SKILL.md) and use the CLI or MCP.
- Configure the MCP server `va-desktop` as a local stdio process with command `va` and arguments `["mcp"]`. If the client has its own PATH, point it to the absolute path of `va`, or use the absolute Node.js path with the absolute `bin/va.js` path followed by `mcp`.
- MCP tools include `va_start`, `va_status`, `va_actions`, `va_perform`, `va_stop`, `va_say`, `va_photo`, and `va_selfie`. The photo and selfie tools return PNGs directly.
- Bots running under the same macOS user can call `va ... --json` as a subprocess. The CLI emits an `ok` flag and an error code and message on failure, with a nonzero exit status. To send a photo, upload the returned `path` as an attachment from your bot. Remote bots can use a bridge on the machine running VA.

Desktop control uses a per-user Unix socket on macOS and a named pipe on Windows. A sandboxed client needs access to local IPC.

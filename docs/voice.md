# Voice, captions, and vision

[VA home](../README.md) · [简体中文](voice.zh-CN.md)

[Voice and lip sync](#voice-and-lip-sync) · [System captions](#system-audio-captions) · [Screen and music](#screen-observation-and-system-music) · [Camera](#camera-photos-and-questions)

## Voice and lip sync

Under **Settings → Voice** (设置 → 语音), choose a system voice, ZipVoice, GPT-SoVITS, or CosyVoice2. The system voice picker searches installed voices by name or language. VA shows cached results while it refreshes the list. Choose a voice and click **Preview Current Voice** (试听当前音色). On macOS, you can download additional system voices in Accessibility settings, then refresh the list in VA. [Apple system voice settings](https://support.apple.com/zh-cn/guide/mac-help/mchlp2290/mac)

![Global and per-avatar voice settings with the installed voice search results](screenshots/system-voice.png)

```bash
va config run system-voices --json
va config set voice '{"provider":"system","systemVoice":"Tingting"}' --json
```

Speaking styles include natural conversation, lively conversation, soft and thoughtful speech, and stage delivery. Each style changes gestures and adjusts rate and volume where supported by the selected voice provider. During Doubao calls, lip sync follows the original playback.

VA shows the dialogue bubble first and starts narration when audio is ready. Synthesis skips emoji and emoticons, which remain visible in subtitles. Long replies are split at sentence-ending punctuation. While one segment plays, VA prepares the next. Lip sync follows audio, and the avatar can speak and perform actions together. Audio for the same line, provider, voice, and style is reused from memory during the current app run.

### Set a voice for each avatar

Choose **Current Avatar** (当前角色) in Voice settings. Each avatar can inherit the global voice or use its own provider, reference recording, or voice. The avatar appears while VA reads its voice settings and warms up ZipVoice in the background. The global settings hold the synthesis service addresses and ZipVoice runtime path.

To bundle a voice with a model, put a file with the same basename and the `.voice.json` suffix next to it. For example, `Paul.voice.json` next to `Paul.vrm` can contain `{"provider":"zipvoice","zipvoice":{"referenceAudio":"Paul-Reference.wav","referenceText":"Exact recording transcript."}}`. Keep the audio path relative to the model folder. A voice saved for that avatar in VA settings takes precedence.

```bash
va config get model-voice --json
va config set model-voice '{"model":{"id":"va-cover"},"voice":{"provider":"system","systemVoice":""}}' --json
va config run voice-preview --json
va config set model-voice '{"voice":null}' --json
```

An empty `systemVoice` uses the OS default. Specify the model by catalog `id` or local `path`. Omitting the model targets the current avatar. A null `voice` restores inheritance. MCP clients use the `model-voice` config group with `va_config_get` and `va_config_set`, or call `voice-preview` via `va_config_run`. Pass `{"scope":"global"}` to preview the global voice.

### Local voice cloning

VA uses **Sherpa-ONNX + ZipVoice-Distill INT8** for local cloning in Chinese and English. VA loads enabled models in the background. In the project test on an Apple M4 using four CPU threads and a 3.3-second reference, three Chinese lines of 15–25 characters synthesized in approximately 0.61–0.99 seconds each after warm-up. [ZipVoice models and examples](https://k2-fsa.github.io/sherpa/onnx/tts/zipvoice.html)

1. On macOS, run `make zipvoice-tts` from the repository. It installs the virtual environment and model under `~/Library/Application Support/VA Desktop/zipvoice-tts`. On Windows, enter the Python executable with sherpa-onnx installed and the downloaded model directory. [Windows setup (Chinese)](../WIN.md)
2. Under **Voice → ZipVoice**, choose roughly three seconds of clear speech. VA transcribes the reference on-device. Use 24 kHz mono 16-bit PCM WAV. With FFmpeg on PATH, VA can also convert other WAV, M4A, and MP3 files. VA reads the recording from its original path.
3. Save the voice and preview it. Action commands run silently. To hear the avatar speak during a gesture, enable reply narration for the active integration and have the agent put the dialogue in its reply. If synthesis fails during conversation, VA falls back to the system voice. The preview reports synthesis errors.

The reference recording and speech text are processed on-device.

```bash
va config set voice '{"provider":"zipvoice","zipvoice":{"referenceAudio":"/path/to/reference.wav","referenceText":"Hello, I am here."}}' --json
```

### Connect GPT-SoVITS or CosyVoice2

With the default URL and port 9880 free, VA starts a local GPT-SoVITS v2 worker when selected or previewed. It preloads weights, caches the current 3–10 second recording by content and streams punctuated API V2 fragments at 32 kHz over pipes. Slow inference triggers extra playback buffering. The process exits on a voice change, app exit or five idle minutes. A running service, custom URL or missing installation keeps the HTTP path.

The optional runtime lives in `gpt-sovits-runtime` under VA Desktop's application data folder. It needs a compatible `.venv`, [upstream source](https://github.com/RVC-Boss/GPT-SoVITS/tree/6d51ffceafbf240145619af4c92408a6e54b7924) in `source` with default v2 weights, HuBERT, RoBERTa, fast_langdetect and G2PW models in their upstream locations, and local `nltk_data` for English. These assets are not bundled. Run `node scripts/benchmark-local-voices.mjs` in a development checkout for a silent local comparison.

On Apple silicon Macs, the default CosyVoice2 URL enables local startup if port 50000 is free and a compatible MLX runtime is installed in `~/Library/Application Support/VA Desktop/cosyvoice2-runtime`. VA uses `.venv/bin/python` with the local model, HF cache and MLX audio overlay. The worker communicates over pipes, preloads model weights, caches two reference profiles in memory and streams longer lines. The 4 GiB MLX cache limit covers reusable buffers only. Model weights and active inference buffers consume additional memory. It exits on voice changes, app exit or five minutes of inactivity. Existing servers and custom URLs keep using HTTP.

For a separate service, install and start it, then select its tab under **Settings → Voice**. Enter the service URL and select a reference recording. VA transcribes the reference on-device for CosyVoice2. The preview uses the VA desktop interface language.

- **GPT-SoVITS** defaults to `http://127.0.0.1:9880/tts`. Use API V2 with a Mandarin reference recording at a path the service can read. [GPT-SoVITS API](https://github.com/RVC-Boss/GPT-SoVITS/blob/main/api_v2.py)
- **CosyVoice2** defaults to `http://127.0.0.1:50000/inference_zero_shot`. Start the FastAPI server with CosyVoice2-0.5B. VA sends the reference recording and wraps the service's 24 kHz PCM output in a WAV for playback. [CosyVoice FastAPI](https://github.com/QwenAudio/CosyVoice/blob/main/runtime/python/fastapi/server.py)

In the CLI or MCP, select `gpt-sovits` or `cosyvoice2` in the `voice` configuration group. Set `endpoint` and `referenceAudio` in the corresponding provider object. You can also supply a known transcript in `referenceText`. VA sends the narration text and reference transcript to the configured endpoint. GPT-SoVITS receives the reference audio path and CosyVoice2 receives the audio file.

## System audio captions

On macOS 26 or later, open **Settings → Voice → System Audio Captions**, choose the language spoken in the video or meeting, and turn on the switch. On first use, allow VA to record system audio in **Screen & System Audio Recording**. VA transcribes audio played by Mac apps and shows captions next to the avatar and in Settings. Captions continue with Settings closed. Turn off the switch or quit VA to stop capture. To switch between system audio captions and Doubao call captions, stop the current captions first.

Speech recognition runs on the Mac and may download a speech model the first time you use a language. System audio captions process live playback audio. For optional on-device translation, choose a target language before enabling captions and download the required languages in macOS **General → Language & Region → Translation Languages**. Settings pairs each translation with its source caption. The source caption is available while a translation is pending or if a language pack is missing.

![macOS voice settings for agent microphone language, system audio captions, and on-device translation](screenshots/system-captions.png)

```bash
va config run system-captions-status --json
va config run system-captions-start '{"language":"en-US","translateTo":"zh-CN"}' --json
va config run system-captions-stop --json
```

The status operation returns supported languages and the current captions. Omit `translateTo` to show the source captions alone. MCP clients can use the same operations through `va_config_run` and pass the languages in `parameters`. [va-desktop Skill](../skills/va-desktop/SKILL.md)

On Windows, the same settings panel can transcribe playback from the default speaker locally using the Windows recognizer or SenseVoice. Choose the caption language in that panel. Windows shows source captions only, so omit `translateTo` or pass an empty string. Turn off the switch or quit VA to stop capture. System audio captions and Doubao captions run one at a time. [Windows caption and language settings (Chinese)](../WIN.md#系统音频字幕与识别语言)

## Screen observation and system music

Enable screen observation and music-follow separately under **Settings → Screen and Music** (设置 → 屏幕与音乐). Both features start off and pause when the avatar is hidden. Screen observation supports intervals of `10s`, `30s`, `1min`, `5min`, `10min`, `30min`, `1h`, `6h`, and `24h`. The default is `10s`. If analysis falls behind, VA keeps only the newest pending screenshot.

```bash
va sense interval 30
va sense screen on
va sense music on
va senses --json
```

![Screen observation interval, recording permission, and music-follow settings](screenshots/screen-and-music.png)

On macOS, grant VA screen recording permission in **Privacy & Security → Screen & System Audio Recording**, then restart. When running from source, macOS may attribute the permission to the terminal that launched VA.

Screen observation sends screenshots to the selected local agent. If the agent uses a remote model service, it may forward the image to that service. Switching to Doubao or a bot channel pauses screen observation. MCP clients can request a single observation with `va_observe` and read status with `va_senses`.

When an integration is selected, music-follow can run separately from screen observation. macOS classifies system audio on-device. VA plays a supported dance when it detects music and stops when the music ends or the setting is turned off. With click-through off, petting the avatar can interrupt the dance. Windows requires its local Zipformer audio classifier. Run `va config run music-detection-status --json` to check readiness before enabling it. [Windows music detection setup (Chinese)](../WIN.md#跟随音乐自动跳舞)

## Camera photos and questions

```bash
va camera --out /tmp/va-camera.jpg
va camera --ask 'What objects are in this photo?' --agent codex
```

`va camera` takes one JPEG with the default camera and then releases it. Grant camera permission when the OS prompts you. `--ask` passes the image and question to the selected vision-capable agent, such as Codex, Claude Code, OMP, or a custom adapter that accepts images. Use `--agent` and `--model` to override the configuration for that request. A remote model service receives the photo when selected. Add `--out` to save the image as well.

For MCP, `va_camera` returns a JPEG to the caller. Pass `question` to have VA run the visual question and return a text answer.

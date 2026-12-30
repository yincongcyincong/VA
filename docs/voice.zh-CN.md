# 语音、字幕与视觉

[VA 首页](../README.zh-CN.md) · [English](voice.md)

[音色与口型](#语音和口型) · [系统字幕](#系统音频字幕) · [屏幕与音乐](#视觉-agent-与系统音乐) · [摄像头](#摄像头拍照与问答)

## 语音和口型

「设置 → 语音」可选择**本机音色**、**ZipVoice**、**GPT-SoVITS**、**CosyVoice2**。选择本机音色后，点击「搜索本机音色或语言」即可浏览列表，也可以输入「中文」或「婷婷」来筛选。VA 会先显示上次读取的音色，再在后台更新列表。当前选择会自动保存，「试听当前音色」会播放测试台词。更多音色可在 macOS「系统设置 → 辅助功能 → 阅读与朗读 → 系统声音」中下载，完成后回到 VA 点「刷新」。命令行可用 `va config run system-voices --json` 查看音色名称，再用 `va config set voice '{"provider":"system","systemVoice":"Tingting"}' --json` 切换。[Apple 朗读音色设置](https://support.apple.com/zh-cn/guide/mac-help/mchlp2290/mac)

![语音设置中的全局和角色音色切换、本机中文音色搜索结果](screenshots/system-voice.png)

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

1. macOS 可在项目目录运行 `make zipvoice-tts`，安装器会在 `~/Library/Application Support/VA Desktop/zipvoice-tts` 创建 Python 虚拟环境并下载模型。Windows 用户在「运行路径」中填写已安装 sherpa-onnx 的 Python 和模型目录。参考录音要使用 24 kHz 单声道 16 位 PCM WAV，也可安装 FFmpeg 并将其加入 PATH，由 VA 处理其他 WAV、M4A 和 MP3。详情见 [Windows 适配说明](../WIN.md)。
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

## 系统音频字幕

在 macOS 26 或更新版本中，打开「设置 → 语音 → 系统音频字幕」，选择视频或会议使用的语言，再打开开关。首次使用时，按系统提示允许 VA 在「屏幕与系统音频录制」中录制系统音频。VA 会转写各应用播放的声音，字幕显示在角色旁和设置里。关闭设置窗口后仍可使用，关闭开关或退出 VA 会停止采集。在系统音频字幕与豆包通话字幕之间切换时，先关闭当前字幕。

字幕在本机生成，首次使用某种语言时可能需要下载语音识别模型。系统音频字幕仅实时处理播放声音。想显示译文，可以在开启字幕前选择目标语言，并在 macOS「通用 → 语言与地区 → 翻译语言」下载对应的语言包。设置页只显示与当前原文对应的译文。翻译未完成或语言包缺失时，可以先看原文。

![macOS 语音设置中的 Agent 麦克风语言、系统音频字幕和本机翻译](screenshots/system-captions.png)

```bash
va config run system-captions-status --json
va config run system-captions-start '{"language":"en-US","translateTo":"zh-CN"}' --json
va config run system-captions-stop --json
```

状态查询返回支持的语言和当前字幕。省略 `translateTo` 时只显示原文。MCP 使用 `va_config_run` 的同名操作，启动时把语言放进 `parameters`。 [va-desktop Skill](../skills/va-desktop/SKILL.md)

Windows 也能在同一设置页为默认扬声器的播放声音生成本机字幕，识别使用 Windows 系统引擎或 SenseVoice，字幕语言在此单独选择。Windows 当前只显示原文，CLI 和 MCP 请省略 `translateTo` 或传空字符串。启用开关后开始采集，关闭开关或退出 VA 即停止。系统音频字幕与豆包字幕每次启用一种。[Windows 字幕与识别设置](../WIN.md#系统音频字幕与识别语言)

## 视觉 Agent 与系统音乐

在 VA 的「设置 → 屏幕与音乐」分别开启屏幕观察和音乐跟随。两项功能默认关闭，角色隐藏时暂停。观察间隔可选 `10s`、`30s`、`1min`、`5min`、`10min`、`30min`、`1h`、`6h`、`24h`，默认 `10s`。截屏按间隔发起，分析较慢时只保留一张最新待处理截图。也可用 `va sense interval 30`、`va sense screen on` 和 `va sense music on`，状态可用 `va senses --json` 查询。首次使用时，在 macOS 的「隐私与安全性 → 屏幕与系统音频录制」授权 VA，然后退出并重新启动。源码模式下，macOS 可能将授权归给启动 VA 的终端。

![屏幕观察的间隔选项、录制权限入口和音乐跟随开关](screenshots/screen-and-music.png)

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

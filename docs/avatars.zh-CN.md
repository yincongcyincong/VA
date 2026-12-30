# 模型与动作

[VA 首页](../README.zh-CN.md) · [English](avatars.md)

[角色展示](#3d-角色展示) · [导入模型](#导入模型) · [自定义动作](#自定义动作) · [半身视角](#半身视角)

## 默认角色

VA 使用本机 Hunyuan3D-2mv 分别生成默认角色的头部与身体。macOS 和 Windows 共用 [VA Cover.vrm](../assets/models/VA%20Cover.vrm)，文件内含贴图、骨骼和表情。打包后在 `app.asar` 内保留相同路径。查看[建模记录](hunyuan3d-cover-notes.md)和[模型署名](../assets/models/ATTRIBUTION.md)。

## 3D 角色展示

在 [VA Models 模型库](https://github.com/yincongcyincong/VA-models#downloads) 查看角色预览并下载 VRM，包括《凡人修仙传》的[银月](https://github.com/yincongcyincong/VA-models/tree/main/assets/models/yin-yue)和[宋玉](https://github.com/yincongcyincong/VA-models/tree/main/assets/models/song-yu)。下载后，在「设置 → 模型库 → 预览本机文件」中打开。

| DeepSeek | Claude | GPT | Gemini | GLM |
| :---: | :---: | :---: | :---: | :---: |
| <img src="gallery/deepseek.png" width="150" alt="VA 中的 DeepSeek 角色"> | <img src="gallery/claude.png" width="150" alt="VA 中的 Claude 角色"> | <img src="gallery/gpt.png" width="150" alt="VA 中的 GPT 角色"> | <img src="gallery/gemini.png" width="150" alt="VA 中的 Gemini 角色"> | <img src="gallery/glm.png" width="150" alt="VA 中的 GLM 角色"> |

| Grok | Qwen | Kimi | MiniMax | 豆包 |
| :---: | :---: | :---: | :---: | :---: |
| <img src="gallery/grok.png" width="150" alt="VA 中的 Grok 角色"> | <img src="gallery/qwen.png" width="150" alt="VA 中的 Qwen 角色"> | <img src="gallery/kimi.png" width="150" alt="VA 中的 Kimi 角色"> | <img src="gallery/minimax.png" width="150" alt="VA 中的 MiniMax 角色"> | <img src="gallery/doubao.png" width="150" alt="VA 中的豆包角色"> |

以上十款 AI 娘的图片均由 VA 渲染。两端使用同一批 VRM，腿部初始姿态、鞋底和衣物蒙皮等静态修正随模型提供。模型由 ApprenTice 制作，角色设计基于 ZipZipPipe 的《大 AI 与小 AI 们》，展示图沿用 CC BY-NC-SA 4.0。[AI 娘全家桶原帖](https://www.aplaybox.com/details/model/3uR3BbUTlkUW) · [模型署名及许可](https://github.com/yincongcyincong/VA-models/blob/main/assets/models/ai-girls/LICENSE.md)

**DeepSeek 其他形象**提供泳装和珍珠白蕾丝两套混元 V3，在两端的模型库中均可下载。 [预览及下载](https://github.com/yincongcyincong/VA-models/tree/main/assets/optional-models)

## 配置与互动

鼠标靠近角色或底部控制条所在位置时，顶部显示角色名，底部显示拖动把手和设置齿轮。拖动名字或把手移动角色，重启后会回到上次摆放的位置。点击齿轮可打开设置，开启鼠标穿透时也可使用。还可以从菜单栏「VA」选「设置…」、按 **Control + Option + V** 或执行 `va settings`。设置里的「角色大小」滑块可实时调整 40–110%，也可以执行 `va scale 55`。默认大小为 68%，调整后会保存。关闭鼠标穿透后，单击角色就能触发摸摸，无需接入智能体。杜兵等有头部骨骼的角色会歪头，羚羚羊等静态模型会整体轻跳、左右晃动。拖动模型仍可旋转视角。

「桌面角色 → 界面主题」可在经典、樱花漫画、星夜霓虹之间切换。主题会同时应用到设置窗口和桌面对话气泡。

设置窗口右上角的「界面语言」下拉框可以选中文或 English。设置、控制条和菜单会立即切换，重启后沿用上次选择。VA 下一轮发送的默认角色 Prompt、动作说明和回复语言要求也会一起切换。自定义人设原样保留，语音识别语言独立设置。CLI 可执行 `va config set desktop '{"language":"en"}' --json`，用 `zh-CN` 切回中文。MCP 对应 `va_config_set` 的 `desktop` 配置组，`va_prompt` 可查看当前语言的完整 Prompt。正在进行的豆包通话可点「同步通话提示词」应用新语言。

![桌面角色设置中的模型检测、界面主题、角色大小、视角和鼠标穿透](screenshots/desktop.png)

## 导入模型

「设置」中的「桌面模型」可以选择 PMX、VRM、GLB、glTF、FBX 或 OBJ。通过终端切换可用 `va model "/path/to/character.vrm"`，查询用 `va model --json`，恢复默认用 `va model default`。导入成功后会记住模型路径。带外部资源的模型请连同贴图、`.bin` 或 `.mtl` 一起解压，保留相对目录结构。

导入前会检查文件、可见网格和实际渲染结果，检测通过后才替换当前角色。可先点「检测模型…」或执行 `va model-check "/path/to/character.glb" --json`，预查骨骼、表情目标和动画片段。检测失败会保留当前角色。模型能渲染时，缺少部分贴图会显示提醒。

「设置 → 模型库 → 3D 模型」默认只列出 VA 封面角色和 10 款标准版 AI 娘。安装包内置封面角色，AI 娘可点「下载并预览」或「下载并使用」从 [VA Models](https://github.com/yincongcyincong/VA-models) 下载，之后可离线使用。其他目录角色和已导入模型包中的角色可按名称搜索。本机文件可通过「预览本机文件…」打开。

![模型库的默认角色 3D 预览、模型搜索和导入入口](screenshots/model-library.png)

包警长（Paul）是用混元重建的可选角色，支持眨眼、挥手和舞蹈。可在模型库中下载，也可导入本机 VRM。 [下载包警长 VRM](https://github.com/yincongcyincong/VA-models/blob/main/assets/models/paul/Paul.vrm?raw=true) · [模型署名](https://github.com/yincongcyincong/VA-models/blob/main/assets/models/ATTRIBUTION.md)

### 导出 AI 娘模型

AI 娘原包提供七款静态 GLB，DeepSeek、Claude 和 GPT 提供 Blender 5.2 源文件。安装 Blender 5.2 或更新版本后，可以用以下命令为这三款导出 GLB。脚本保留已有的 GLB，导出后在模型库重新导入解压目录。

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

## 自定义动作

角色空闲时会在原有呼吸和眨眼之间穿插待机动作。VA 每隔约 18–32 秒从当前模型支持的「待机」动作里选一个，例如左右观察或放松站姿，连续两次会尽量选不同动作。待机动作保持静默，收到对白或动作指令时会让位。

在「设置 → 动作」打开 `performance.json`。编辑并保存后点「重新加载配置」，也可执行 `va actions --reload`。配置出错时，VA 会保留上一份可用配置。配置路径可用 `VA_PERFORMANCE_CONFIG` 指定。

从源码维护内置动作时，每个角色在 `config/model-actions/` 下有独立 JSON。调单个角色的舞步、比心或手势，只改对应文件。Windows 专用动作参数也放在同一份角色配置中。共用动作仍由 `config/action-presets.json` 提供。日常自定义可继续编辑本机的 `performance.json`。[角色配置索引](../config/model-actions/index.json) · [字段与示例](motion-presets.md)

![动作设置中的类别、舞步预览和重新加载配置按钮](screenshots/actions.png)

让 Agent 代做时，使用 [Agent 自定义动作指南](agent-custom-actions.md) 或仓库里的 [VA Skill](../skills/va-desktop/SKILL.md)。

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

在「设置 → 桌面角色」修改「角色名称」。保存后，角色名牌、菜单、台词和角色 Prompt 都可以使用新名称。在「设置 → 动作」选中动作，可编辑全局台词或当前角色的专属台词。编辑台词或 Prompt 时，用 `{{name}}` 引用当前名称。MCP 用 `va_character` 读取角色信息，命令行可用 `va character --json`。[动作台词配置](motion-presets.md#动作级字段)

MCP 的 `va_actions` 和 `va_prompt` 会读取运行中的动作、表情和角色名。改完动作配置后用 `va_reload_actions`，再从 `supported: true` 和 `supportedExpressions` 选择编号。`va_perform` 静默表演，`va_say` 单独朗读并显示对白。`va_selfie` 可传入 `action` 和 `expression`，在表演过程中抓拍并返回 780 × 1040 的透明 PNG。CLI 可用 `va selfie --action pose-heart --expression smile --out /tmp/va-selfie.png --json`，也支持当前模型可用的自定义动作。省略动作时使用默认摆拍。角色隐藏或 VA 退出时也可以自拍。

## 半身视角

「设置 → 角色视角」可选择全身或半身，重启会恢复上次视角。也可执行 `va view portrait` 或 `va view full`。

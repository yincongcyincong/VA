# Models and actions

[VA home](../README.md) · [简体中文](avatars.zh-CN.md)

[Gallery](#3d-avatar-gallery) · [Import a model](#import-a-model) · [Custom actions](#custom-actions-and-expressions)

## Default avatar

We built the head and body separately with Hunyuan3D-2mv running locally. Both platforms use [VA Cover.vrm](../assets/models/VA%20Cover.vrm) with embedded textures, a skeleton, and facial expressions. The path inside `app.asar` is `assets/models/VA Cover.vrm`. See the [modeling notes in Chinese](hunyuan3d-cover-notes.md) and [model credits](../assets/models/ATTRIBUTION.md).

## 3D avatar gallery

Browse [VA Models](https://github.com/yincongcyincong/VA-models#downloads) for previews and VRM downloads, including [Yin Yue (银月)](https://github.com/yincongcyincong/VA-models/tree/main/assets/models/yin-yue) and [Song Yu (宋玉)](https://github.com/yincongcyincong/VA-models/tree/main/assets/models/song-yu). To open a downloaded VRM, choose **Settings → Model Library → Preview local file**.

| DeepSeek | Claude | GPT | Gemini | GLM |
| :---: | :---: | :---: | :---: | :---: |
| <img src="gallery/deepseek.png" width="150" alt="DeepSeek avatar in VA"> | <img src="gallery/claude.png" width="150" alt="Claude avatar in VA"> | <img src="gallery/gpt.png" width="150" alt="GPT avatar in VA"> | <img src="gallery/gemini.png" width="150" alt="Gemini avatar in VA"> | <img src="gallery/glm.png" width="150" alt="GLM avatar in VA"> |

| Grok | Qwen | Kimi | MiniMax | Doubao |
| :---: | :---: | :---: | :---: | :---: |
| <img src="gallery/grok.png" width="150" alt="Grok avatar in VA"> | <img src="gallery/qwen.png" width="150" alt="Qwen avatar in VA"> | <img src="gallery/kimi.png" width="150" alt="Kimi avatar in VA"> | <img src="gallery/minimax.png" width="150" alt="MiniMax avatar in VA"> | <img src="gallery/doubao.png" width="150" alt="Doubao avatar in VA"> |

VA rendered all ten previews. Both platforms use the same VRMs, which include fixes to leg bind poses and skinning around shoes and clothing. ApprenTice built the models based on ZipZipPipe's character designs. The preview images are licensed under CC BY-NC-SA 4.0. [Original model pack](https://www.aplaybox.com/details/model/3uR3BbUTlkUW) · [Model credits and license](https://github.com/yincongcyincong/VA-models/blob/main/assets/models/ai-girls/LICENSE.md)

**Other DeepSeek appearances** include Hunyuan V3 swimwear and pearl-white lace avatars, available in the Model Library on both platforms. [Previews and downloads](https://github.com/yincongcyincong/VA-models/tree/main/assets/optional-models)

## Desktop controls and models

Move the pointer near the avatar to reveal its name and controls. Drag the name or the bottom handle to move it. VA restores the last position after restart. Drag the model to rotate the view. Turn off click-through and click the avatar to pet it, even with agent integration off. Rigged avatars such as Doberman tilt their heads. Static models such as Linglingyang bounce and sway. Open Settings from the gear, the VA menu, or `va settings`. On macOS, **Control + Option + V** also opens it. The size slider supports 40–110%, with a default of 68%. To change it from the CLI, run `va scale 55`.

Choose **中文** or **English** from the **Interface language** dropdown in the Settings header. The interface, control bar, and menu update immediately, and VA remembers your choice across restarts. The next prompt uses that language for the default avatar description, action instructions, and expected reply. Custom persona text stays as written. Speech recognition has its own language settings. Use `va config set desktop '{"language":"en"}' --json` or the MCP tool `va_config_set` with the `desktop` section. Set the value to `zh-CN` for Chinese. Run `va prompt` or call `va_prompt` to inspect the current prompt. In an active Doubao call, use **Sync call prompt** to send the updated language instructions.

Choose a theme under **Desktop Avatar → Theme** (桌面角色 → 界面主题). The theme applies to Settings and the desktop dialogue bubble. The **Avatar view** (角色视角) setting switches between full-body and half-body views and persists across restarts.

![Desktop avatar settings for model checks, theme, size, view, and click-through](screenshots/desktop.png)

## Import a model

Import PMX, VRM, GLB, glTF, FBX, or OBJ in Settings or with `va model "/path/to/character.vrm"`. Keep external textures, `.bin`, and `.mtl` files next to the model with their relative paths intact. Run `va model-check "/path/to/character.glb" --json` to inspect visible geometry, bones, morph targets, and animation clips. VA checks rendering before switching models and reports missing textures.

**Settings → Model Library** shows the Cover Avatar and ten standard AI Girls by default. VA ships with the Cover Avatar. Choose **Download and preview** or **Download and use** to get an AI Girl from [VA Models](https://github.com/yincongcyincong/VA-models) for offline use. Search by name to find other catalog avatars and imported packs, or use **Preview local file** to open a model on your computer.

![Model Library with a 3D preview, search, and import controls](screenshots/model-library.png)

PMX and VRM support built-in actions when the necessary rig or expressions are present. GLB, glTF, and FBX can use embedded animation clips. OBJ is for static display. The preview lists compatible actions and expressions. You can also open Aplaybox or VRoid Hub from the library and download a model in your browser.

### Export AI Girls models

The original AI Girls pack includes seven static GLBs and Blender 5.2 source files for DeepSeek, Claude, and GPT. To export the GLBs or rebuild the animated VRMs, use Blender 5.2 or newer. The VRM export requires the Blender VRM add-on. [Blender VRM add-on](https://vrm-addon-for-blender.info/en-us/installation/)

```bash
blender --background --factory-startup --disable-autoexec --python-exit-code 1 --python scripts/export-ai-girls.py -- "/path/to/extracted-pack"
blender --background --disable-autoexec --python-exit-code 1 --python scripts/export-ai-girls-vrm.py -- \
  "/path/to/extracted-pack" "/path/to/vrm-output"
```

## Custom actions and expressions

While idle, the avatar occasionally plays a short gesture alongside its usual breathing and blinking. VA chooses a supported action from the Idle category after roughly 18–32 seconds, avoiding consecutive repeats where possible. Idle gestures stay silent and yield to requested actions and speech.

Open `performance.json` under **Settings → Actions** and reload it after editing. VA keeps the last valid configuration when an edit fails. Use `VA_PERFORMANCE_CONFIG` to select a different file. IDs start with a lowercase letter and may contain lowercase letters, numbers, and hyphens. You can reuse a built-in `motion`, bind a model `clip`, or give a `bones` map with X, Y, and Z angles. Use the bone, clip, and morph names reported by model inspection.

When editing the source, each avatar has its own JSON file under `config/model-actions/` for dances, poses, and gestures, including Windows-specific tuning. Shared defaults live in `config/action-presets.json`. Windows dances use alternating steps and blend back to idle when they finish or are stopped. Individual avatars can set their own stride and knee bend. [Avatar configuration index](../config/model-actions/index.json) · [Motion presets (Chinese)](motion-presets.md) · [Windows behavior (Chinese)](../WIN.md#当前模型与动作)

```json
{
  "actions": {
    "hello-wink": {
      "label": "Wink and wave",
      "category": "greeting",
      "seconds": 2.5,
      "motion": "wave",
      "expression": "wink",
      "dialogue": ["Hey, I see you!"]
    }
  },
  "expressions": {
    "wink": {
      "label": "Wink",
      "pmx": { "ウィンク": 0.8 },
      "vrm": { "blinkLeft": 0.8 }
    }
  }
}
```

Use `pmx`, `vrm`, or `morphs` for expression targets and weights from 0 to 1. Omit `category` to place an action under Custom. Run `va act hello-wink` to play the example on a compatible model. For MCP, reload with `va_reload_actions` and read `va_actions` before selecting an ID. [Custom actions and the agent response protocol (Chinese)](agent-custom-actions.md)

![Action categories, dance previews, and the reload button](screenshots/actions.png)

| Sample | Source |
| --- | --- |
| Fox, an animated GLB | [Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Fox) |
| BoxTextured, a glTF with separate texture and BIN files | [Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/BoxTextured) |
| Seed-san, a VRM 1.0 model | [VRM Consortium](https://github.com/vrm-c/vrm-specification/tree/master/samples/Seed-san) |
| Blocky Characters in FBX, OBJ, and GLB | [Kenney on OpenGameArt](https://opengameart.org/content/3d-rigged-characters) |

Change the display name under **Settings → Desktop Avatar**. Under **Settings → Actions**, select an action and edit its global dialogue or override it for the current avatar. Use `{{name}}` in prompts or dialogue to reuse the display name. Use `va character --json` or MCP's `va_character` to inspect the current dialogue. [Action dialogue configuration](motion-presets.md#动作级字段)

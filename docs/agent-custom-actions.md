# 给 VA 添加自定义动作和表情

用户描述的是想看到的动作。Agent 负责检查当前模型、编辑动作配置、重载和试演。仓库内可以用 `node bin/va.js` 代替下面的 `va`。

## 对话如何触发动作

```bash
va prompt
va prompt --voice
```

在「设置 → 桌面角色 → 角色 Prompt」编辑人设和 CLI 操作说明。用 `{{name}}` 引用当前角色名，用 `{{actionCommands}}` 插入当前模型支持的 `va act` 和 `va express` 命令。重载动作或切换模型后，命令清单会重新生成。`va prompt` 输出给本地 Agent 的完整内容，`va prompt --voice` 输出给豆包与机器人频道的版本。

用户可以直接说「挥挥手」「露出微笑」「跳一段侧步摇摆」，也可以直接说自定义动作的名字。Agent 可以根据对话决定是否表演。它应优先照顾明确请求，平常聊天时按需使用表情或保持待机。

本地文本 Agent 通过 MCP 的 `va_perform` 或终端的 `va perform` 静默执行表演，调用会立即返回任务 ID。`action` 和 `expression` 使用当前模型支持的编号，两者可以只填一个。要说的话直接写进最终回复正文。VA 收到回复后即可显示字幕，开启自动朗读时，音频就绪即可播放。动作和朗读可以重叠。

机器人频道和语音使用完整的第一人称短句，例如「太好了！我来侧步摇摆。」「我露出微笑。」VA 在收到回复或完整语音字幕后执行对应动作。豆包客户端可在已绑定对话里点「同步角色能力」。

用户明确要求发自拍时走频道的附件能力。可用 `va_selfie` 的 `action` 和 `expression` 参数选择动作和表情，也可执行 `va selfie --action pose-heart --expression smile --out /tmp/va-selfie.png --json`。支持当前模型可用的自定义动作。理解结果时要区分已安排表演和已经拍照、送达。

## 先读取模型和配置

```bash
va model --json
va actions --config-path --json
```

- 用 `model.checked` 确认当前模型通过加载和渲染检测。如果用户给的是尚未导入的文件，先运行 `va model-check "/绝对路径/角色.vrm" --json`，再按用户要求决定是否替换桌面角色。
- 用 `model.motions` 找可直接复用的内置动作，用 `model.bones`、`model.morphs`、`model.clips` 获取当前模型的骨骼、表情目标和动画片段。引用时沿用原名，包括大小写和空格。
- 读取 `va actions` 返回的 `configPath`。这是运行中的 VA 使用的配置文件，包含 `VA_PERFORMANCE_CONFIG` 指定的路径。用本机文件工具打开它。需要配置路径时，MCP 可以调用 `va_actions` 并传入 `{"includeConfigPath":true}`。

## 把用户意图翻译成配置

内置动作定义、程序曲线、手部和腿部求解参数见 [动作预设配置](motion-presets.md)。

在已有 JSON 的 `actions` 和 `expressions` 对象中增加或更新条目，保留用户的其他动作和表情。动作和表情编号以小写英文字母开头，后续可用小写字母、数字或连字符，最长 40 个字符。

用 `va actions --json` 中的 `categories` 查看类别编号。自定义动作可通过 `category` 加入现有类别，省略时显示在「自定义」。`va actions --category 说话 --supported` 可筛选当前模型支持的说话动作。

| 用户想要的效果 | 配置方式 |
| --- | --- |
| 把挥手、飞吻或跳舞改成自己的表演 | 用 `motion` 复用内置动作，加上 `seconds` 和默认 `expression` |
| 做一个新的姿势，例如歪头打招呼 | 用 `bones` 为模型已有骨骼添加 X、Y、Z 轴的角度偏移。角度单位为度，取值 −180 到 180 |
| 编排从一个姿势过渡到下一个姿势的舞步 | 用 `timeline.keyframes` 设置骨骼姿势、位移和转身 |
| 让同一句「比心」在不同模型上用不同姿势 | 用 `models` 按 `va model --json` 返回的 `modelKey` 覆盖时间轴、手臂底姿势或手腕扭转分配 |
| 播放模型里录好的完整动作 | 把 `clip` 设为 `model.clips` 中的原名，并填写播放时长 |
| 让角色做新的表情 | 在 `expressions` 中为模型的表情目标指定 0 至 1 的权重 |

例如，模型检测结果包含 `wave` 和 `head`，PMX 表情目标包含 `ウィンク`。可以合并下列配置来做「歪头眨眼问好」。同一个表情也给支持 `blinkLeft` 的 VRM 定义了对应权重。

```json
{
  "actions": {
    "hello-wink": {
      "label": "歪头眨眼问好",
      "category": "greeting",
      "motion": "wave",
      "seconds": 2.5,
      "bones": { "head": [0, 0, 12] },
      "expression": "wink"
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

`seconds` 的范围是 0.25 到 30。表情的目标分组用 `pmx`、`vrm` 或通用模型的 `morphs`。模型没有目标时，按实际支持情况选一个可用效果。模型带有 `Run` 片段时，动作也可以直接写成 `{"label":"小跑","seconds":3,"clip":"Run"}`。

## Windows 完整动作参数

Windows 的所有内置动作（含待机、说话、手势、摆拍和舞蹈）由 JSON 参数驱动。[`config/windows-motion.json`](../config/windows-motion.json) 中的 `base` 是共用参数，`motions` 是各动作的基础参数。各模型的覆盖放在 [`config/model-actions/`](../config/model-actions) 中对应文件的 `windows` 和 `windowsStride` 字段。播放器负责采样、过渡和 IK 求解。

日常调节修改运行时 `performance.json` 的 `actions.<编号>.parameters`，或通过 `va config set actions` 提交同样的补丁。`va config get actions --json` 返回合并后的完整有效参数（包括 `idle`），旧配置没有 `parameters` 时自动继承默认值。自定义动作继承其 `motion` 指向的参数。嵌套对象逐字段合并，数组整体替换；`parameters: null` 恢复整组默认参数，整个动作值为 `null` 则移除该动作的覆盖。直接编辑文件后执行 `va actions --reload --json`；配置错误会保留上一份有效动作。修改用于后续播放，正在播放的动作完成后采用新参数。

例如先把侧步摇摆调得保守一些，保存以下内容为本机 `motion-patch.json`：

```json
{
  "actions": {
    "dance-side": {
      "parameters": {
        "feet": {
          "stride": 0.65,
          "lift": 0.04,
          "sink": 0.018,
          "sinkPulse": 0.008,
          "kneeDirection": [0, 0, 1],
          "maxKneeBend": 95,
          "footYawLimit": 40
        }
      }
    }
  }
}
```

```powershell
node bin/va.js config set actions --file motion-patch.json --json
```

这组数值用于减小运动幅度，不代表已经修好具体模型的扭腿。需要按模型实测膝盖朝向、腿部蒙皮和足部朝向。角度约束超出可达范围时，求解器会优先保住关节约束，脚可能无法完全到达目标点。

| 参数 | 含义与单位 |
| --- | --- |
| `envelope.fadeIn` / `fadeOut` | 动作进入、退出的秒数 |
| `transition.seconds` / `secondsPerRadian` | 中断或结束后回到下一姿态的最短秒数、每弧度所需秒数 |
| `signals` | 动作的命名标量信号，支持数字或算术表达式；可调整频率和幅度 |
| `rotations` | 关节 X、Y、Z 的局部旋转，单位弧度；每项可填数字或表达式 |
| `offsets` | 在 `rotations` 上叠加的关节旋转，单位弧度，**在腿部 IK 前**执行 |
| `position` / `yaw` | 根节点 XYZ 位移、朝向；位移为模型场景单位，朝向为弧度 |
| `feet.enabled` | 启用脚步 IK；`false` 时使用配置的关节旋转 |
| `feet.mode` / `beats` | `steps` 按落脚点运动，`turn` 交替迈步转身；拍数为一次完整表演的拍数 |
| `feet.track.right` / `left` | 落脚点序列，每点 `[x,y,z]`，以模型腿长为单位，相对于各脚初始落点 |
| `feet.stride` / `lift` / `stepPitch` | 点步的整体步幅系数、抬脚高度、抬脚时脚掌俯仰弧度；转身模式的高度用 `lift`，转身半径取模型实际站距 |
| `feet.sink` / `sinkPulse` / `bounce` | 基础下蹲、每拍下蹲、半拍弹跳幅度，均以腿长为单位 |
| `feet.weightShift` / `advance` | 支撑脚切换时的横向重心位移、前后重心跟随比例 |
| `feet.balanceHeight` / `balanceWeight` | 由两脚高度差计算承重变化时的灵敏度和权重幅度 |
| `feet.kneeDirection` | 身体局部坐标中的膝盖弯曲参考方向；`[0,0,1]` 朝前 |
| `feet.maxKneeBend` / `reach` | 最大膝盖弯曲角度（度）、最大伸展比例，避免极限折叠和完全伸直 |
| `feet.footPitchLimit` / `footYawLimit` | 脚掌最大俯仰、相对身体的最大扭转角度，单位度 |
| `feet.turn` / `stance` | 转身总弧度、没有实测站距时的半站距/腿长；转身总角度同时驱动身体与落脚朝向 |
| `feet.modelStride` | 按 VRM 元数据模型名设置的步幅比例，乘在 `stride` 上，用于短裙等模型 |
| `hands` | 手部模式；`null` 关闭手部 IK 与附加舞蹈手势 |
| `hands.kind: "dance"` | `frequency`、`phase`、`forearmRoll`、`flex`、`bias` 控制频率、左右相位、前臂旋转和手腕摆动；角度为弧度 |
| `hands.kind: "reach"` | `arms` 按左右手设置锚点、目标、肘弯朝向、指向与掌面；目标位移以臂长为单位，`release` 为开始进度和过渡长度 |
| `hands.arms.<侧>.anchor` | `shoulder` 肩膀、`head` 头部、`center` 两肩中点；`target` 是 XYZ 偏移，`swing` 是摆动幅度 |
| `hands.arms.<侧>.fingers` / `palm` | 手指和掌面的方向向量；`fingerSwing` 调节手指摆动方向 |
| `hands.arms.<侧>.endAnchor` / `endTarget` / `endFingers` / `endPalm` | 手势释放时插值到的完整终点配置，例如飞吻从嘴边伸到身体前方 |
| `hands.gap` / `arms.<侧>.gap` | 双手间距相对掌长的系数、每只手的间距方向，主要用于比心 |
| `hands.curl` / `curlStep` | 弯指弧度和逐指增量 |
| `relaxedArms.angle` | 静止时手臂与垂直向下的夹角，单位弧度；`null` 关闭对齐 |
| `speechStyle` / `speech` | 说话动作风格，以及各风格的频率、点头、歪头、身体与手臂幅度及生成信号。口型同步独立保留 |
| `wristTwist` | 把手腕轴向旋转分配到前臂的比例，0 到 1 |
| `models` / `posture` | 按 VRM 元数据名称覆盖本动作参数，以及静止站姿的根位移、关节与足部目标。可在 `parameters.models.<VRM 名称>.posture` 配置角色专属站姿 |

表达式仅支持 `+ - * / **`、括号及 `sin`、`cos`、`tanh`、`abs`、`min`、`max`、`sqrt`、`clamp`、`smooth`、`ease`、`positiveSquare`；不执行 JavaScript。可引用 `pi`、`time`（按默认动作周期换算的秒数）、`now`、`progress`、`strength`、`turnAngle`、模型手臂标定值与说话姿态输入。`signals` 可互相引用，循环、未知变量或配置字段会被拒绝。整个动作的 `seconds` 改变播放速度，`parameters.seconds` 定义信号的参考周期。需要自由编辑腿部曲线时优先用 `parameters.rotations` 和 `offsets`；旧字段 `bones` 是 IK 完成后的角度叠加，可能破坏足部约束。

Windows 默认配置按模型区分舞步。GLM、GPT 保留脚步 IK 与左右交替迈步，并减少下蹲、步幅和骨盆扭转以适应长裙。Kimi 使用小步幅和 35° 最大屈膝，转身使用 12 个交替步。MiniMax 保留小水平步幅，提高抬脚轨迹并使鞋掌保持水平。动作参数在各模型的 JSON 中。Windows 播放器按实际落脚点和模型转轴计算转身接触位置。MiniMax 双脚鞋底的网格修复已写入两端共用的 VRM。[模型配置索引](../config/model-actions/index.json)



## 按模型调整比心和舞步

比心的基础姿势保存在 [动作预设](../config/action-presets.json)，Claude 的内置覆盖在 [claude.json](../config/model-actions/claude.json)。在自己的 `performance.json` 中覆盖某个模型时，只需写要改的字段。以下示例将 Claude 比心时的前臂扭转分担比例设为 0.5。

```json
{
  "actions": {
    "pose-heart": {
      "models": {
        "builtin:Claude": { "wristRoll": 0.5 }
      }
    }
  }
}
```

- `models` 的键用 `va model --json` 返回的 `modelKey`，包括内置模型的 `builtin:` 前缀。为某个模型填 `null` 可取消它的专用配置，`models: null` 可取消该动作的所有模型专用配置。
- `armBase: "idle"` 让时间轴从待机手臂姿势开始，`"motion"` 沿用所选动作的手臂。程序生成的动作可用 `wristRoll` 把手腕扭转分给前臂，范围为 0 到 1。
- `timeline.keyframes` 最多 120 帧，`at` 是从 0 到 1 的动作进度，按递增顺序填写。每根骨骼在自己的关键帧之间插值，在首尾之外保持最近的姿势。`bones` 内填局部旋转，可用 XYZ 角度或 XYZW 四元数。
- `root` 可填写 `[x, y, z, yaw]`，前三项以角色身高为单位，向右、向上、向前为正，`yaw` 是绕 Y 轴的角度。`fadeIn` 和 `fadeOut` 按秒设置，填 0 可直接使用关键帧结果。
- 设为 `category: "dance"` 后，自定义时间轴会出现在常规舞蹈目录。指定 `motion` 可在已有动作上编排。省略 `motion` 时以待机为底，适合独立编辑舞步。

下面的四秒舞步用手臂、腿部和根节点共同完成一次侧移转身。骨骼编号以当前模型的 `bones` 清单为准。

```json
{
  "actions": {
    "side-turn": {
      "label": "侧移转身",
      "category": "dance",
      "seconds": 4,
      "timeline": {
        "fadeOut": 0,
        "keyframes": [
          { "at": 0, "bones": { "rightArm": [0, 0, 50], "rightLeg": [0, 0, 0] }, "root": [0, 0, 0, 0] },
          { "at": 0.5, "bones": { "rightArm": [0, 0, 20], "rightLeg": [0, 0, 18] }, "root": [0.2, 0, 0, 180] },
          { "at": 1, "bones": { "rightArm": [0, 0, 50], "rightLeg": [0, 0, 0] }, "root": [0, 0, 0, 360] }
        ]
      }
    }
  }
}
```

## 重载、验证和试演

```bash
va actions --reload --json
va act hello-wink --json
va act '歪头眨眼问好' --json
```

1. 重载后确认返回的动作有 `supported: true`，并确认表情在 `supportedExpressions` 里。`va actions --supported` 可只看当前模型能播放的条目。MCP 可以用 `va_reload_actions` 重载，再用 `va_perform` 传入 `{"action":"hello-wink"}`。
2. 用户要求播放或验收时试演。用 `--expression` 覆盖本次表情，或单独运行 `va perform --expression wink`。配置阶段保留原模型，预检通过且用户要求切换时再导入。
3. 遇到 `PERFORMANCE_CONFIG` 时，根据错误修正 JSON 后重新加载。VA 会继续用上一份有效配置。遇到 `MODEL_ACTION` 时，重新核对当前模型的骨骼和片段。遇到 `BUSY` 时，等当前表演结束再试。

把动作编号和验证结果告诉用户。配置路径用于本机编辑，发往机器人频道的结果只需要动作编号和状态。

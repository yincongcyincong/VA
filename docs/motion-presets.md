# VA 动作预设配置

[共用动作预设](../config/action-presets.json)定义 29 个基础动作和默认表情，包含待机、说话、问候、互动、情绪、摆拍和舞蹈。手动试演、语音触发、音乐跟舞和自拍共用动作目录和播放器。模型加载、语音采样、插值和关节求解由播放器提供。

## 调整单个模型的内置动作

每个模型的舞蹈和其他动作集中在自己的 JSON 文件中，见 [模型配置索引](../config/model-actions/index.json)。例如，调整 MiniMax 的侧步或比心改 [minimax.json](../config/model-actions/minimax.json)，调整 GLM 改 [glm.json](../config/model-actions/glm.json)。`actions` 为空时沿用共用动作。[星神](../config/model-actions/star-god.json) 使用 PMX 文件名作为模型键。VRM 使用元数据中的模型名，可以通过 `va model --json` 核对。

| 模型文件字段 | 用法 |
| --- | --- |
| `applySharedToImports` | 默认关闭。开启后，`shared` 也按模型名称及名称别名匹配导入的同款 VRM。 |
| `actions.<动作编号>.shared` | 内置模型的动作覆盖，例如 `animation`、`timeline`、`armBase` 或 `wristRoll`。 |
| `actions.<动作编号>.windows` | Windows 的动作参数覆盖，按 VRM 元数据中的名称匹配。 |
| `actions.<动作编号>.windowsStride` | Windows 内置模型的额外步幅倍率，对应 `feet.modelStride`。 |
| `windowsAliases` | 可选。为同一套 Windows 动作参数登记旧 VRM 名称。 |

编辑仓库配置后重启 VA。所有角色都需要同步调整时，再修改共用的 [动作预设](../config/action-presets.json) 或 [Windows 基础参数](../config/windows-motion.json)。运行时的自定义调整可通过本机 `performance.json` 热重载。

## 从用户配置开始

1. 用 `va model --json` 读取 `modelKey`、`bones` 和 `clips`。骨骼名称区分大小写，按结果填写。内置模型的键带 `builtin:` 前缀。
2. 用 `va actions --config-path --json` 找到本机的 `performance.json`。只写需要新增或覆盖的 `actions` 和 `expressions`。通过 CLI 或 MCP 写入时，使用 `va config set actions` 或 `va_config_set` 的 `actions` 配置组。
3. 执行 `va actions --reload --json`。解析失败时，VA 保留上一份有效动作目录，并返回出错字段。
4. 用 `va actions --supported --json` 确认当前模型能执行该动作，再用 `va act <动作编号> --json` 试演。验证穿模或拉伸时，分别看进入、动作峰值和退出。模型切换后重复检查。

播放器先读取内置定义，再合并用户动作字段，最后按当前 `modelKey` 应用模型覆盖。新动作可用 `motion` 引用一个内置动作，取得它的程序动画基底和按模型的调整。已存在的动作编号沿用原名称、分类、时长和表情，用户填写的字段优先。

- `models` 可覆盖 `animation`、`timeline`、`armBase`、`wristRoll` 和 `dialogue`。某个模型的值为 `null` 时取消该模型覆盖。整个 `models` 为 `null` 时取消此动作的所有模型覆盖。
- `animation.signals` 和 `animation.body.bones` 按名称合并。`animation.dance` 下的 `channels`、`pose`、`bones`、`feet`、`ground` 按各自的字段合并。数组整体替换。`animation.hand` 和 `timeline` 各自整体替换。
- `animation: null` 关闭程序动作层，仍可使用时间轴、骨骼偏移、模型片段和表情。`hand: null` 关闭手部引导，`dance: null` 关闭程序舞步，`timeline: null` 取消关键帧覆盖。某条已有曲线可设为数字 `0`。
- `idle` 的 `seconds: 0` 表示持续待机。为它配置非零时长和时间轴，可循环播放待机动作。自动播放的「左右观察」等短待机动作仍按各自动作编号配置。

## 动作级字段

| 字段 | 用法 |
| --- | --- |
| `label`、`category`、`seconds` | 显示名称、目录分类、一次播放的秒数。普通动作时长为 0.25 到 30 秒。舞步设为 `dance` 可加入常规跳舞选择池。 |
| `motion` | 选择预设基底，例如 `wave` 或 `dance-side`。新动作省略时以 `idle` 为底。程序采样按原预设时长缩放到本次时长。 |
| `clip`、`expression`、`dialogue` | 模型内置动画片段、默认表情编号、动作台词。片段和骨骼名称可在 `va model --json` 中查找。 |
| `bones` | 固定的局部 XYZ 角度偏移，单位为度，叠加在求解和关键帧之后。 |
| `armBase`、`wristRoll` | `armBase: "idle"` 采用待机手臂并关闭程序手部引导，`"motion"` 使用动作手臂。 `wristRoll` 为 0 到 1 的前臂分担比例，保留手掌朝向；显式设置时替代模型的自动分担，`0` 表示关闭。 |
| `timeline` | 关键帧时间轴，包含 `keyframes` 和可选的 `fadeIn`、`fadeOut`。 |
| `animation`、`models` | 程序动作参数和按模型的覆盖。 |

在「设置 → 动作」选中一个动作后，可切换「全局默认」或「当前角色」编辑台词并朗读预览。保存后写入同一个 `performance.json`。全局台词位于 `actions.<动作编号>.dialogue`，角色台词位于 `actions.<动作编号>.models.<modelKey>.dialogue`。每行一句，可用 `{{name}}` 引用角色名。角色台词填 `null` 时继承全局台词，全局台词填 `null` 时使用原 `character.json` 和内置默认。空数组表示该动作没有台词。

## 关键帧编排

时间轴适合直接编排姿态、侧移和转身。每帧的 `at` 为从 0 到 1 的动作进度，必须严格递增，每个动作最多 120 帧。每根骨骼只在自己的关键帧间插值，轨道首尾之外保持最近姿态。最多可控制 64 根骨骼。

- `bones` 的三个分量是局部 XYZ 角度（度），四个分量是 XYZW 四元数。两种表示都会转为四元数并使用球面插值。
- `root` 是相对基底的 `[x, y, z, yaw]`。前三项以模型身高为单位，正方向为右、上、前，最后一项为绕 Y 轴的角度（度）。转一整圈可按顺序写 0、180、360。若关键帧本身已经收尾，可以用 `fadeOut: 0` 保留最后一段转动。
- `fadeIn` 和 `fadeOut` 以秒为单位。时间轴在程序动作和手部求解之后应用，再叠加固定骨骼偏移。配置纯关键帧舞蹈时，可组合 `animation: null` 和 `models: null` 从中性身体基底开始。

例子和试演命令见 [自定义动作和表情](agent-custom-actions.md#按模型调整比心和舞步)。

## 程序动作配置

当动作需要随节拍重复、根据手臂长度定位手掌，或做接地脚步时，可使用 `animation`。复制相近的内置预设再修改字段，可以保留它的物理参数和模型兼容条件。

| 字段 | 值和作用 |
| --- | --- |
| `requires`、`requiresFootwork` | 所需骨骼数组和是否要求腿部 IK。接地舞步在支持的模型上使用腿部 IK。 |
| `blend` | `[进入秒数, 退出秒数]`，控制程序动作强度的平滑变化。每段最多占动作时长的三分之一。 |
| `armOpening`、`standing` | 默认手臂展开比例 0 到 1，及是否保持站立强度为 1。 |
| `relaxArms`、`bindArms` | 是否采用模型的松弛手臂姿势，或在静音时用默认绑定手臂。 `relaxArms: "always"` 也会在并行朗读时生效。 |
| `speechStyle`、`liveSpeech` | 可用 `natural`、`lively` 或 `thoughtful` 选择说话样式。 `liveSpeech` 允许正在播放的语音驱动当前动作的说话姿势。 |
| `strideScale` | 脚步幅度比例。 |
| `signals`、`body` | 动作信号和局部骨骼曲线。 `body.bones` 是骨骼到 XYZ 曲线的映射，`body.yaw` 是根节点转角。单位为弧度。 |
| `hand`、`dance` | 可选的手部瞄准和脚步驱动器。 |

### 曲线

曲线可写成一个数字或数学表达式字符串。支持加减乘除、幂 `**`、括号，以及 `sin`、`cos`、`abs`、`min(a,b)`、`max(a,b)`、`clamp(x)`、`positiveSquare(x)`。其中 `clamp` 把值截在 0 到 1，`positiveSquare` 先取非负部分再平方。常量 `pi`、`tau` 分别是 π 和 2π。函数角度以弧度为单位。表达式只读取列出的数值变量，支持在同一个曲线映射里引用排在前面的曲线。

- 身体输入包括 `elapsed`（基底动作秒数）、`progress`、`strength`、`swing`、`release`、`standing`、`armRest`、`armForward`、`breathing`，左右臂绑定角 `rightBindDrop`、`leftBindDrop`，跟随语音的 `thinking`、`gesture_lean`、`gesture_hand`、`gesture_oppositeHand`、`gesture_tilt`、`gesture_pitch`，及舞步输出 `sway`、`pulse`、`rightStep`、`leftStep`、`rightLift`、`leftLift`、`danceYaw`。
- 每个内置身体信号在未指定时为 0。特定动作可声明自己的信号，再从该动作的 `body` 读取它。共享骨骼基底和内置变量名在预设文件顶层的 `body`、`signals` 中列出。
- `dance.channels` 的初始输入为 `elapsed`、`strength`。 `dance.pose` 可输出 `sway`、`pulse`、`rightStep`、`leftStep`、`rightLift`、`leftLift`、`x`、`y`、`yaw`。其表达式应自行乘 `strength`，舞步的 `bones` 是另加的局部弧度偏移，由播放器乘 `strength`。

这个配置保留侧步的脚落地轨迹，并把 Qwen 的步幅和转身角单独调小。

```json
{
  "actions": {
    "dance-side": {
      "models": {
        "builtin:Qwen": {
          "animation": {
            "strideScale": 0.75,
            "dance": { "pose": { "yaw": "stride * 0.09 * strength" } }
          }
        }
      }
    }
  }
}
```

### 脚步数据

`dance.feet` 提供基础脚步。它使用 `dance.channels.beat` 定位节拍序号，读取 `right`、`left` 两条循环轨道。每条轨道至少两拍，值为 `[x, y, z]`，以角色腿长为单位。`lift` 是两拍之间的离地高度，`accentHeld` 可给重复的非原点落脚位加抬脚动作。模型缺少脚部控制时，支持该舞步的模型沿用 `pose` 的位移和转身。

`dance.ground` 提供接地版轨迹。普通接地舞步配置 `beats`、`lift` 和 `track: {right, left}`。 `bounce` 是额外下蹲幅度。圆形转身可用 `spin: true`，再设置整数 `beats`、转数 `turns`、抬脚高度 `lift` 和脚掌前倾弧度 `pitch`。接地求解器保持支撑脚的位置，身体位移来自支撑脚和重心。需要按绝对路径移动时可使用时间轴的 `root`。

内置舞蹈的节拍、抬脚高度、接地轨迹、下蹲幅度和转身参数统一在 `action-presets.json` 的 `animation.dance.ground` 中编排。Windows 加载时将这些值与 `windows-motion.json` 的 `danceFeet` 默认值合并，再应用单个动作的 `feet` 覆盖。Windows 的转身动作保留静止轨迹，供切换为普通步伐时使用。单个模型和用户的 Windows 覆盖仍使用原有字段。

### 手部数据

- `mode: "aim"` 用于定位手腕。可指定 `right`、`left`，或用 `mirror` 为双边提供同一份配置，镜像时 X 分量乘以左右符号。目标 `from`（可选 `to`）由 `anchor` 和手臂总长单位的 `offset: [x,y,z]` 定义。锚点可选 `shoulder`、`head`、`center`。 `center` 为双肩中点，可用 `gap` 追加相对于两掌长度的间距。`bend` 指手肘弯曲方向，`fingers`、`palm` 分别控制指尖和掌心朝向。
- 瞄准设置支持以 `frequency`（弧度/秒）驱动正弦摆动。可以为目标填 `swing`，为手指填 `fingerSwing`。配置 `release: [开始进度, 持续进度]` 后，`to`、`fingerRelease`、`palmRelease` 控制释放动作。可用 `return: [开始进度, 持续进度]` 平滑回到起始手势。 `clavicle` 是锁骨抬起角度，`curl: [起始弧度, 递增弧度]` 控制有指关节的模型，`roll` 启用前臂分担扭转。也可用 `forearmFacing` 让手腕沿前臂方向摆动。
- `mode: "follow"` 让手掌随前臂运动。 `frequency`、`phase` 控制摆动频率和相位，`roll`、`flex`、`restFlex` 控制扭转和屈伸。可选的 `reach` 包含 `max`、`loweredMax`（手臂正常和垂下时的伸展上限）、`loweredRange`（在两者之间切换的垂直范围）、`front`（最小前伸距离）、`lift`、`liftScale`、`liftBase`（锁骨抬起的上限、比例和起算位置），以及肘部偏向 `bend`。距离按手臂总长归一化，抬起角度以弧度为单位。字段例子见内置的 `dance-arm-wave` 封面角色覆盖。

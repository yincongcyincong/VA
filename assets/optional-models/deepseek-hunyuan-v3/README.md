# DeepSeek 混元身体 V3 制作目录

目标是用 Hunyuan3D-2mv 重新生成泳装、珍珠白蕾丝内衣两套身体，统一身体与 DeepSeek 原头部的比例、肤色和柔和卡通材质。头、头发、表情、口腔和鲸鱼尾巴保留源 VRM 的独立网格与绑定。

两套 VRM 草稿已在本机 CPU 上生成，并通过 Windows 站立、挥手、抬腿和站姿恢复检查。[`models.json`](models.json) 的文件字节数和 SHA-256 对应当前 VRM，来源、头尾指纹和检查项记录制作阶段。两套均可在 VA 的「设置 → 模型库 → 预览本机文件」中选择对应 VRM，再设为桌面角色。

- [泳装 V3 VRM](DeepSeek-Swimwear-Hunyuan-V3.vrm)
- [珍珠白蕾丝内衣 V3 VRM](DeepSeek-Pearl-Lace-Hunyuan-V3.vrm)

![两套实际 VRM 的同角度预览](body-comparison.png)

这是建模草稿。Windows 构建的模型库新增「DeepSeek泳装混元 V3」与「DeepSeek珍珠白蕾丝内衣混元 V3」。

泳装版的肩臂已改用同骨架原始模型的独立手臂表面，肩部通过保留 UV 的过渡网格接回混元躯干，消除抬臂时的腋下外翻折边。肘部增加平滑的静态体积过渡，改善弯曲时线性蒙皮造成的变薄；手臂顶点色重新匹配面部肤色。头部、头发、尾巴、骨架、表情与躯干服装贴图保持不变。修正在 VRM 内，两端播放器共用同一资产；90°、120°弯肘厚度和抬臂接缝由 `test/hunyuan-arm-surfaces.test.js` 检查。可用 `scripts/repair-hunyuan-arm-surfaces.py <修复前的泳装VRM> --out <新VRM>` 重建。

肩部连接使用网格的真实边界环重新缝合，并补齐局部开口；躯干和双臂的组合表面通过闭合边和一致朝向检查。已有第一版肩臂修复的 VRM 可用 `scripts/seal-hunyuan-arm-surfaces.py <输入VRM> --out <新VRM>` 补齐，完整重建脚本会自动执行该步骤。泳装伸懒腰将手腕旋转的前臂分担限制为 `wristRoll: 0.3`，避免翻掌时肘部过度扭转；两端播放器均尊重显式比例，不重复叠加自动分担。

泳装版胸前裸露皮肤上的两处鱼形投影已从身体贴图中清除，使用图案上方相邻皮肤补色并柔和过渡，保留泳衣本身的鱼图案。网格、UV、骨架、蒙皮、表情及其他贴图保持不变。可用 `scripts/repair-hunyuan-skin-projection.py <输入VRM> --out <新VRM>` 重建，修改范围与贴图哈希记录在 `models.json` 和 `extras.vaChestSkinProjectionRepair`。

两套 VRM 的内裤下沿已在内嵌身体贴图中补齐对应服装材质：泳装延续原有彩虹渐变，珍珠白内衣延续原有白色蕾丝花纹。身体材质保持完全不透明。Windows 与 macOS 使用同一份资产，无需播放器特判；网格、UV、蒙皮、骨骼、表情和其他贴图保持不变。可用 `scripts/repair-hunyuan-groin-texture.py` 从修复前的 VRM 重建，纹理哈希和修改范围记录在 `models.json` 与 VRM 的 `extras.vaGroinGarmentRepair` 中。

`*-body-reference.png` 是内置 image_gen 生成的身体设定图。`inputs/` 是为混元裁出的正面、左侧和背面输入；`reference-spec.json` 保存参考、提示词要求和生成参数。这些图片不是已经完成的新 3D 身体。

推理入口：

```powershell
build/hunyuan3d-runtime/venv/Scripts/python.exe scripts/hunyuan-fix-decoder.py
build/hunyuan3d-runtime/venv/Scripts/python.exe scripts/hunyuan-deepseek-body.py --outfit both --steps 30 --resolution 256 --encoder-size 252 --int8
```

使用 `build/hunyuan3d-runtime/source` 中经 Git 对象校验的腾讯官方几何推理源码，以及 `build/hunyuan3d-2mv/hunyuan3d-dit-v2-mv` 中经 SHA-256 校验的权重。生成期间不访问外部模型仓库。Python 依赖与缓存都位于独立的 `build/hunyuan3d-runtime` 目录，依赖版本保存在其中的 `requirements-lock.txt`。

原始几何与每步潜变量保存到 `build/deepseek-hunyuan-v3`。原始 GLB 仍需要材质制作、与原模型拼接、蒙皮转移和动作验证，不能直接作为完成的可动画 VRM 发布。V2 交付文件已移除；重建时从 Git 历史读取原始身份模板，提交及 SHA-256 固定在 `reference-spec.json`，因此需要包含该提交的完整 Git 历史。

本机使用动态 INT8 线性层量化与 252 像素视图编码来降低 CPU 推理耗时；原始权重不变。省略 `--int8 --encoder-size 252` 可使用完整精度、518 像素编码。两种设置的产物需要分别记录和检查。

量化仅用于采样模型与图像编码器，网格 VAE 保持 FP32。上游指定提交的分层解码器会把细化网格坐标误转为整数；`hunyuan-fix-decoder.py` 对本地推理副本修正这一行，并在 `source-patches.json` 记录原 Git 对象和修改后的 SHA-256。修复已通过已知球面形状的多层解码验证。指定上游提交及文件哈希保存在 `runtime-source.json`，当前 Windows CPU 环境的依赖版本保存在 `runtime-requirements-cpu.txt`。

若只有解码失败，已完成的采样检查点可以直接重新解码，不必重跑 30 步：

```powershell
build/hunyuan3d-runtime/venv/Scripts/python.exe scripts/hunyuan-decode-body.py --outfit swimwear --resolution 256
```

中断后，用同一组生成参数追加 `--resume` 可从已完成的采样步继续。检查点包含潜变量、采样步、服装和推理设置；不匹配的设置会被拒绝。完成的 GLB 会先验证 SHA-256，再跳过重新生成。

`scripts/hunyuan-deepseek-assemble.py` 负责把检查后的身体恢复到原骨架的 T 姿势、转移蒙皮权重，并通过 xatlas 展开 UV。`scripts/hunyuan-body-texture.py` 把三视图颜色连续烘焙为独立贴图，减少皮肤投影色带。拼接器逐字节指纹检查头部、头发、尾巴网格的顶点和形变数据，并核对原表情绑定未变。`build/deepseek-hunyuan-v3/verification` 中的文件仅为 V2 网格制作的流程验证样本，不是混元生成结果。

生成网格的手指有粘连，所以使用 `--original-hands` 保留原来分开的、可活动的手部拓扑，通过腕部过渡网格接到新身体；`--smooth 12` 清理生成网格的表面噪点。鞋底权重固定到脚部，脚踝上方平滑过渡。身体材质从三视图连续烘焙，并用原面部贴图的肤色做校准。Windows 的手腕动作参数分别保存在 [泳装版](../../../config/model-actions/deepseek-swimwear-v3.json) 和 [珍珠白蕾丝版](../../../config/model-actions/deepseek-pearl-lace-v3.json) 的动作配置中。

手部接缝位于腕关节向前臂内侧 0.04 模型单位处，完整替换生成的手掌残留。侧面参考图的手掌遮住了臀部，烘焙时排除该区域的手形投影，用前后视图的皮肤补色，避免臀部出现额外的手掌印记。头、头发、表情、口腔和尾巴不参与这次清理。

手部接缝与投影遮挡的回归检查：`build/hunyuan3d-runtime/venv/Scripts/python.exe test/hunyuan-body-hands.py`。

手臂网格沿上臂、肘部和腕部的绑定中线校直，保留各截面的粗细，在肩部和原手掌处平滑过渡，再转移对应的蒙皮权重。修正已生成的 VRM 可用 `scripts/hunyuan-straighten-arms.py --model <输入VRM> --outfit swimwear --output <新VRM>`；该步骤保留原 UV 和贴图，并拒绝重复校直或覆盖现有输出。

```powershell
build/hunyuan3d-runtime/venv/Scripts/python.exe scripts/hunyuan-deepseek-assemble.py --outfit swimwear --mesh assets/optional-models/deepseek-hunyuan-v3/swimwear-hunyuan-raw.glb --smooth 12 --original-hands --output build/deepseek-hunyuan-v3/DeepSeek-Swimwear-Hunyuan-V3.vrm
```

原角色设计、头部与尾巴的署名及许可保留在 VRM 元数据中。身体生成所用混元权重和代码的许可见其官方仓库及下载目录中的 `LICENSE`、`NOTICE`。

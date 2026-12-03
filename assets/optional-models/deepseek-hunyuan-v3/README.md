# DeepSeek 混元身体 V3 制作目录

目标是用 Hunyuan3D-2mv 重新生成泳装、珍珠白蕾丝内衣两套身体，统一身体与 DeepSeek 原头部的比例、肤色和柔和卡通材质。头、头发、表情、口腔和鲸鱼尾巴保留源 VRM 的独立网格与绑定。

`*-body-reference.png` 是内置 image_gen 生成的身体设定图。`inputs/` 是为混元裁出的正面、左侧和背面输入；`reference-spec.json` 保存参考、提示词要求和生成参数。这些图片不是已经完成的新 3D 身体。

推理入口：

```powershell
build/hunyuan3d-runtime/venv/Scripts/python.exe scripts/hunyuan-deepseek-body.py --outfit both --steps 30 --resolution 256 --encoder-size 252 --int8
```

使用 `build/hunyuan3d-runtime/source` 中经 Git 对象校验的腾讯官方几何推理源码，以及 `build/hunyuan3d-2mv/hunyuan3d-dit-v2-mv` 中经 SHA-256 校验的权重。生成期间不访问外部模型仓库。Python 依赖与缓存都位于独立的 `build/hunyuan3d-runtime` 目录，依赖版本保存在其中的 `requirements-lock.txt`。

原始几何与每步潜变量保存到 `build/deepseek-hunyuan-v3`。原始 GLB 仍需要材质制作、与原模型拼接、蒙皮转移和动作验证，不能直接作为完成的可动画 VRM 发布。现有 V2 和原版资产在制作期间保留。

本机使用动态 INT8 线性层量化与 252 像素视图编码来降低 CPU 推理耗时；原始权重不变。省略 `--int8 --encoder-size 252` 可使用完整精度、518 像素编码。两种设置的产物需要分别记录和检查。

中断后，用同一组生成参数追加 `--resume` 可从已完成的采样步继续。检查点包含潜变量、采样步、服装和推理设置；不匹配的设置会被拒绝。完成的 GLB 会先验证 SHA-256，再跳过重新生成。

`scripts/hunyuan-deepseek-assemble.py` 负责把检查后的身体恢复到原骨架的 T 姿势、转移蒙皮权重，并通过 xatlas 展开 UV。`scripts/hunyuan-body-texture.py` 把三视图颜色连续烘焙为独立贴图，减少皮肤投影色带。拼接器逐字节指纹检查头部、头发、尾巴网格的顶点和形变数据，并核对原表情绑定未变。`build/deepseek-hunyuan-v3/verification` 中的文件仅为 V2 网格制作的流程验证样本，不是混元生成结果。

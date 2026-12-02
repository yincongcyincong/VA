# DeepSeek Windows 参考图身体 V2

先生成 `swimwear-concept.png` 与 `pearl-lace-concept.png` 两张正侧背设定图，再以图片的轮廓和颜色构建两套身体。生成提示词保存在 `reference-spec.json`。

两套模型采用同一套身体比例。身体网格根据参考图的肩、腰、胯、膝盖与小腿截面调整；皮肤颜色从正面、侧面和背面视图采样，转换为线性顶点色，并沿网格边平滑。保留原版头部、头发、表情、口型，以及身体网格的拓扑和蒙皮权重；膝关节重新定位并重新计算绑定矩阵。蕾丝款根据参考图的杯沿轮廓，从新身体表面构建贴合的衬里，沿用身体的蒙皮权重，并投射参考图中的蕾丝纹理。

重建命令（Python、numpy、Pillow）：

```powershell
python scripts/windows-deepseek-reference.py
```

`models.json` 记录源文件及构建产物的 SHA-256。Windows 打包流程将两套 V2 放入模型库；macOS 打包不引用本目录，不替换原始模型。

原始鲸鱼娘设计：上善无形；角色二次设计：ZipZipPipe；原 3D 模型：ApprenTice。来源、署名和许可保存在 VRM 元数据中。模型衍生资产沿用 **CC BY-NC-SA 4.0**。这两套是 VA 贡献者的参考图重塑版本。

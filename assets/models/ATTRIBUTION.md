# VA 模型与署名

## VA 封面角色

`VA Cover.vrm` 以 [VA 图标](../app-icon.png) 和上一版封面角色为参考。新版保留银蓝双发髻、银叶发夹、青绿色眼睛和珍珠白外套，补上图标里的毛绒肩披和深蓝围巾。

用 imagegen 绘制头部和身体各自的四视图，再用本机 [Hunyuan3D-2mv](https://github.com/Tencent-Hunyuan/Hunyuan3D-2) 分别生成网格。拼接后沿用原人形骨架，贴图和表情数据内嵌在 VRM 中。

双手取自 VA-models 中宋玉常服模型 `Song-Yu.vrm` 的 `Hunyuan hands` 网格。按封面角色的袖口和腕围调整双手大小，重新绑定 30 个指节，并参照脸部肤色调整手部颜色。

`VA Cover Face Detail.png` 和[对应提示词](VA%20Cover%20Face%20Detail.prompt.txt) 是上一版的脸部细节参考。

[封面角色的混元建模心得](../../docs/hunyuan3d-cover-notes.md)

## 可选模型

可选角色的模型、原作者署名及许可见 [VA-models 模型资料](https://github.com/yincongcyincong/VA-models/blob/main/assets/models/ATTRIBUTION.md)。

# VA 模型与署名

## VA 封面角色

`VA Cover.vrm` 取自 VA 原始封面设计，使用银蓝双发髻、青绿色眼睛、银叶发夹和珍珠白立领外套。 [原始封面](../app-icon.png)

身体和完整头部由本机 Hunyuan3D-2mv 生成。新版头部以原角色的 Tripo 正面预览为参考，补绘侧面和背面参考，并重绘正脸、侧脸和下颌至颈部的 UV 贴图。拼接后的 VRM 支持人形骨骼动作、眨眼、表情和元音口型。 [Hunyuan3D-2](https://github.com/Tencent-Hunyuan/Hunyuan3D-2)

封面 VRM 的内嵌贴图包含脸部细节、发色、下颌阴影和手部肤色修正，两端直接加载同一套材质。脸部细节参考图 `VA Cover Face Detail.png` 由内置 imagegen 根据原模型的正交渲染编辑。烘焙时保留放大后的眼部网格和贴图。生成提示词见 [记录](VA%20Cover%20Face%20Detail.prompt.txt)。

[封面角色的混元建模心得](../../docs/hunyuan3d-cover-notes.md)

## AI 娘动作版

[`ai-girls/`](ai-girls/) 收录十款源自同一模型包的动作版 VRM。DeepSeek 复用原骨骼，其余九款由 VA 添加人形骨骼和蒙皮。十款均适配基础表情和口型，并沿用原包的 CC BY-NC-SA 4.0 授权。[动作版授权与改动说明](ai-girls/LICENSE.md) · [原模型包](https://www.aplaybox.com/details/model/3uR3BbUTlkUW)

腿部初始姿态、鞋底与衣物蒙皮权重、DeepSeek 的脸部贴图及口腔材质修正都保存在各自的 VRM 中。

## 包警长（Paul）

包警长的角色原型来自《超级飞侠》，角色设计及相关标识的权利归原权利人。VA 使用本机 Hunyuan3D-2mv 重建三维网格，制作内嵌贴图，并加入人形骨骼、机械关节蒙皮和眨眼表情。这是同人模型，角色素材的权利独立于 VA 源码的 Apache-2.0 许可。[官方角色介绍](https://www.superwings.es/personaje/paul) · [VRM](paul/Paul.vrm) · [模型预览](paul/Preview.png)

## 原包署名说明

## 作者：

[ApprenTice](<https://space.bilibili.com/634972797>)

## images

`images` 中的内容为纯粹的粉丝二次创作，所有角色形象均为虚构的拟人化创作，与各 AI 产品官方立场、运营主体及相关公司无任何关联，不代表对任何 AI 产品的商业评价或技术评测。

`images` 中由本人基于原作创作的角色改编图像，依 CC BY-NC-SA 4.0 授权；转载请保留署名、来源及许可证信息，二次创作须遵循相同许可证。

原作为 [ZipZipPipe](<https://space.bilibili.com/4168597>) 的[《大 AI 与小 AI 们》](<https://www.bilibili.com/video/BV1tE9XBbErS/>)，其版权声明为「依CC BY-NC-SA 4.0非商业使用，二创同协议授权」，使用的素材已原样存放于 `references`。

DeepSeek 鲸鱼娘：上善无形原创角色，ZipZipPipe 二次设计；本目录作品基于 ZipZipPipe 图像再创作。

提示词和制作流程见 [Prompt](<./Prompt.md>)。

本次改编：正面 A 姿态立绘由内置 imagegen 生成，Tripo P2 生成静态模型，Blender 制作预览；沿用上述署名及 CC BY-NC-SA 4.0。

V2: same design reference, regenerated with Tripo H3.1.

import { copyFile, mkdir, appendFile } from 'node:fs/promises';
import { join } from 'node:path';

// Only scripts/build.js's win32 path uses these variants. The original models
// and macOS package retain their existing geometry and materials.
export const windowsReferenceModels = [
  { id: '11_DeepSeek泳装_V2', file: 'DeepSeek-Swimwear-Reference-V2.vrm' },
  { id: '12_DeepSeek珍珠白蕾丝内衣_V2', file: 'DeepSeek-Pearl-Lace-Reference-V2.vrm' },
];

export async function stageWindowsReferenceModels(root, destination) {
  const pack = join(destination, 'assets/models/ai-girls');
  for (const model of windowsReferenceModels) {
    const folder = join(pack, model.id);
    await mkdir(folder, { recursive: true });
    await copyFile(join(root, 'assets/windows-models/deepseek-reference-v2', model.file), join(folder, 'model.vrm'));
  }
  await appendFile(join(pack, 'LICENSE.md'), '\n\n## Windows DeepSeek 参考图身体 V2\n\n'
    + '另附泳装及珍珠白蕾丝两套 Windows 衍生模型。保留原始设计、原 3D 模型的署名和 CC BY-NC-SA 4.0 许可。'
    + 'VA 贡献者依据 2026-12-02 生成的正侧背参考图调整身体轮廓、绘制皮肤顶点颜色，修正膝盖位置与绑定矩阵，调整蕾丝杯沿高度。'
    + '原头部、头发、表情和蒙皮权重沿用原模型。\n', 'utf8');
}

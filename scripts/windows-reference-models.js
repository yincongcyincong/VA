import { copyFile, mkdir, appendFile } from 'node:fs/promises';
import { join } from 'node:path';

// The Windows package copies these shared optional models into its model library.
export const windowsReferenceModels = [
  { id: '13_DeepSeek泳装混元_V3', file: 'DeepSeek-Swimwear-Hunyuan-V3.vrm', directory: 'deepseek-hunyuan-v3' },
  { id: '14_DeepSeek珍珠白蕾丝内衣混元_V3', file: 'DeepSeek-Pearl-Lace-Hunyuan-V3.vrm', directory: 'deepseek-hunyuan-v3' },
];

export async function stageWindowsReferenceModels(root, destination) {
  const pack = join(destination, 'assets/models/ai-girls');
  for (const model of windowsReferenceModels) {
    const folder = join(pack, model.id);
    await mkdir(folder, { recursive: true });
    await copyFile(join(root, 'assets/optional-models', model.directory, model.file), join(folder, 'model.vrm'));
  }
  await appendFile(join(pack, 'LICENSE.md'), '\n\n## DeepSeek 混元身体 V3 草稿\n\n'
    + '另附 Hunyuan3D-2mv 重建身体的泳装与珍珠白蕾丝两套 V3。原头部、头发、表情、口腔和鲸鱼尾巴保留；'
    + 'VA 贡献者于 2026-12-03 生成身体、清理表面、转移蒙皮并烘焙匹配面部肤色的材质。'
    + '手部沿用原拓扑并重新拼接。原始角色、原 3D 模型的署名与 CC BY-NC-SA 4.0 许可保留在 VRM 元数据中。'
    + '生成工具及权重：Tencent-Hunyuan/Hunyuan3D-2mv。\n', 'utf8');
}

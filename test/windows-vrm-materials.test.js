import { modelAssets, skipRemoteModelTests } from './fixtures/model-assets.mjs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('DeepSeek VRM embeds the face atlas selected for its original UVs', { skip: skipRemoteModelTests }, async () => {
  const bytes = await readFile(join(modelAssets, 'assets/models/ai-girls/01_DeepSeek_V7/model.vrm'));
  const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  const texture = name => gltf.materials.find(material => material.name === name).emissiveTexture.index;
  assert.equal(texture('Toon face 4'), texture('Toon face 3'));
  assert.equal(gltf.images[gltf.textures[texture('Toon face 4')].source].name, 'Color');
});

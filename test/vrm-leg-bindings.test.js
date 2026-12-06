import { modelAssets, skipRemoteModelTests } from './fixtures/model-assets.mjs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { Matrix4, Quaternion, Vector3 } from 'three';
const parse = bytes => JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));

const pack = modelAssets && join(modelAssets, 'assets/models/ai-girls');
if (!pack) test('Optional VRM leg-bind fixtures', { skip: skipRemoteModelTests }, () => {});
for (const entry of pack ? await readdir(pack, { withFileTypes: true }) : []) {
  if (!entry.isDirectory()) continue;
  test(`VRM ${entry.name} includes its leg bind transforms`, async () => {
    const bytes = await readFile(join(pack, entry.name, 'model.vrm'));
    assert.equal(bytes.readUInt32LE(8), bytes.length);
    const gltf = parse(bytes);
    const names = ['left', 'right'].flatMap(side => ['UpperLeg', 'LowerLeg', 'Foot', 'Toes'].map(part => side + part));
    const nodes = names.map(name => gltf.extensions.VRMC_vrm.humanoid.humanBones[name].node);
    const world = (gltf, index) => {
      const node = gltf.nodes[index];
      const local = new Matrix4().compose(new Vector3(...(node.translation ?? [0, 0, 0])),
        new Quaternion(...(node.rotation ?? [0, 0, 0, 1])), new Vector3(...(node.scale ?? [1, 1, 1])));
      const parent = gltf.nodes.findIndex(node => node.children?.includes(index));
      return parent < 0 ? local : world(gltf, parent).multiply(local);
    };
    const skin = gltf.skins.find(candidate => nodes.every(node => candidate.joints.includes(node)));
    const accessor = gltf.accessors[skin.inverseBindMatrices];
    const view = gltf.bufferViews[accessor.bufferView];
    const binary = 28 + bytes.readUInt32LE(12);
    for (const index of nodes) {
      const offset = binary + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0) + skin.joints.indexOf(index) * 64;
      const inverseBind = new Matrix4().fromArray(Array.from({ length: 16 }, (_, i) => bytes.readFloatLE(offset + i * 4)));
      const residual = world(gltf, index).multiply(inverseBind).elements;
      assert.ok(residual.every((value, i) => Math.abs(value - (i % 5 === 0 ? 1 : 0)) < 5e-5), gltf.nodes[index].name);
    }
  });
}

import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { repairBundledModelLegs } from '../desktop/vrm-leg-bindings.js';

const parse = bytes => JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
const tail = bytes => bytes.subarray(20 + bytes.readUInt32LE(12));
const model = new URL('../assets/models/ai-girls/03_GPT_V2/model.vrm', import.meta.url);

const pack = new URL('../assets/models/ai-girls/', import.meta.url);
for (const entry of await readdir(pack, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  test(`VRM ${entry.name} restores leg binding without changing meshes, weights or other nodes`, async () => {
    const original = await readFile(new URL(`${entry.name}/model.vrm`, pack)), snapshot = Buffer.from(original);
    const repaired = repairBundledModelLegs(original);
    const before = parse(original), after = parse(repaired);
    assert.notEqual(repaired, original);
    assert.equal(repaired.readUInt32LE(8), repaired.length);
    assert.deepEqual(tail(repaired), tail(original));
    assert.deepEqual(original, snapshot);
    const names = ['left', 'right'].flatMap(side => ['UpperLeg', 'LowerLeg', 'Foot', 'Toes'].map(part => side + part));
    const nodes = names.map(name => after.extensions.VRMC_vrm.humanoid.humanBones[name].node);
    const expected = structuredClone(before);
    for (const index of nodes) expected.nodes[index] = after.nodes[index];
    assert.deepEqual(after, JSON.parse(JSON.stringify(expected)));
    const world = (gltf, index) => {
      const node = gltf.nodes[index];
      const local = new Matrix4().compose(new Vector3(...(node.translation ?? [0, 0, 0])),
        new Quaternion(...(node.rotation ?? [0, 0, 0, 1])), new Vector3(...(node.scale ?? [1, 1, 1])));
      const parent = gltf.nodes.findIndex(node => node.children?.includes(index));
      return parent < 0 ? local : world(gltf, parent).multiply(local);
    };
    const skin = after.skins[0], accessor = after.accessors[skin.inverseBindMatrices];
    const view = after.bufferViews[accessor.bufferView];
    const binary = 28 + repaired.readUInt32LE(12);
    for (const index of nodes) {
      const offset = binary + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0) + skin.joints.indexOf(index) * 64;
      const inverseBind = new Matrix4().fromArray(Array.from({ length: 16 }, (_, i) => repaired.readFloatLE(offset + i * 4)));
      const residual = world(after, index).multiply(inverseBind).elements;
      assert.ok(residual.every((value, i) => Math.abs(value - (i % 5 === 0 ? 1 : 0)) < 5e-5), after.nodes[index].name);
    }
    assert.equal(repairBundledModelLegs(repaired), repaired);
  });
}

test('VRM leg repair leaves the cover, custom outfits and invalid containers intact', async () => {
  for (const path of ['models/VA Cover.vrm',
    'optional-models/deepseek-reference-v2/DeepSeek-Swimwear-Reference-V2.vrm',
    'optional-models/deepseek-reference-v2/DeepSeek-Pearl-Lace-Reference-V2.vrm']) {
    const bytes = await readFile(new URL(`../assets/${path}`, import.meta.url));
    assert.equal(repairBundledModelLegs(bytes), bytes);
  }
  const bytes = await readFile(model);
  for (const value of [Buffer.from('invalid'), bytes.subarray(0, bytes.length - 10)]) {
    assert.equal(repairBundledModelLegs(value), value);
  }
  const invalid = Buffer.from(bytes);
  invalid.writeUInt32LE(0, 24 + invalid.readUInt32LE(12));
  assert.equal(repairBundledModelLegs(invalid), invalid);
});

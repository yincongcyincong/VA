import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { repairWindowsModelLegs } from '../desktop/windows-model-bindings.js';

const parse = bytes => JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
const tail = bytes => bytes.subarray(20 + bytes.readUInt32LE(12));
const model = new URL('../assets/models/ai-girls/03_GPT_V2/model.vrm', import.meta.url);

const pack = new URL('../assets/models/ai-girls/', import.meta.url);
for (const entry of await readdir(pack, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
test(`Windows ${entry.name} restores leg binding without changing meshes, weights or other nodes`, async () => {
  const original = await readFile(new URL(`${entry.name}/model.vrm`, pack)), snapshot = Buffer.from(original);
  const repaired = repairWindowsModelLegs(original);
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
  assert.equal(repairWindowsModelLegs(repaired), repaired);
});
}

test('Windows leg repair leaves the cover, custom outfits and invalid containers intact', async () => {
  for (const path of ['models/VA Cover.vrm',
    'optional-models/deepseek-reference-v2/DeepSeek-Swimwear-Reference-V2.vrm',
    'optional-models/deepseek-reference-v2/DeepSeek-Pearl-Lace-Reference-V2.vrm']) {
    const bytes = await readFile(new URL(`../assets/${path}`, import.meta.url));
    assert.equal(repairWindowsModelLegs(bytes), bytes);
  }
  const bytes = await readFile(model);
  for (const value of [Buffer.from('invalid'), bytes.subarray(0, bytes.length - 10)]) {
    assert.equal(repairWindowsModelLegs(value), value);
  }
  const invalid = Buffer.from(bytes);
  invalid.writeUInt32LE(0, 24 + invalid.readUInt32LE(12));
  assert.equal(repairWindowsModelLegs(invalid), invalid);
});

function rewrite(original, gltf, extra = Buffer.alloc(0)) {
  const json = Buffer.from(JSON.stringify(gltf));
  const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20); json.copy(padded);
  const header = Buffer.from(original.subarray(0, 20));
  const binary = tail(original);
  header.writeUInt32LE(20 + padded.length + binary.length + extra.length, 8);
  header.writeUInt32LE(padded.length, 12);
  return Buffer.concat([header, padded, binary, extra]);
}

test('Windows leg repair rejects bind matrices beyond the BIN chunk even when trailing bytes exist', async () => {
  const original = await readFile(model), gltf = parse(original);
  const skin = gltf.skins[0], accessor = gltf.accessors[skin.inverseBindMatrices];
  const binaryLength = original.readUInt32LE(20 + original.readUInt32LE(12));
  const extra = Buffer.alloc(8 + accessor.count * 64);
  extra.writeUInt32LE(extra.length - 8, 0); extra.write('TEST', 4, 'ascii');
  for (let i = 0; i < accessor.count; i++) for (let k = 0; k < 16; k++) {
    extra.writeFloatLE(k % 5 === 0 ? 1 : 0, 8 + i * 64 + k * 4);
  }
  gltf.bufferViews[accessor.bufferView].byteOffset = binaryLength + 8;
  const malformed = rewrite(original, gltf, extra);
  assert.ok(repairWindowsModelLegs(malformed) === malformed, 'trailing chunks must not supply bind matrices');
});

test('Windows leg repair leaves a cyclic parent chain intact instead of overflowing the stack', async () => {
  const original = await readFile(model), gltf = parse(original);
  const hips = gltf.extensions.VRMC_vrm.humanoid.humanBones.hips.node;
  gltf.nodes[hips].children.push(hips);
  const malformed = rewrite(original, gltf);
  assert.ok(repairWindowsModelLegs(malformed) === malformed, 'cyclic parents must leave the model unchanged');
});

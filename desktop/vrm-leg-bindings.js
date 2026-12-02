import { Matrix4, Quaternion, Vector3 } from 'three';

const bundledMeshes = new Map([
  ['DeepSeek', 'tripo_mesh_dca8b6a7'], ['Claude', 'tripo_mesh_ec785dab.001'],
  ['GPT', 'tripo_mesh_a1fc0bdd'], ['Gemini 娘', 'tripo_mesh_422f7a02'],
  ['GLM', 'tripo_mesh_a2f8a4aa'], ['Grok', 'tripo_mesh_b2594ab4'],
  ['Qwen', 'tripo_mesh_3968ff4d'], ['Kimi', 'tripo_mesh_7c4120df'],
  ['MiniMax', 'tripo_mesh_3f179d3d'], ['豆包', 'tripo_mesh_5a8f1e9f'],
]);

export function isBundledAiGirl(gltf) {
  const meshName = bundledMeshes.get(gltf?.extensions?.VRMC_vrm?.meta?.name);
  return Boolean(meshName && gltf.meshes?.some(mesh => mesh.name === meshName));
}

// These exports straightened their leg nodes without updating the skin's
// inverse bind matrices. Restore the authored bind pose before VRM constructs
// its normalized rig, otherwise even an idle pose folds the shoes.
export function repairBundledModelLegs(bytes) {
  if (bytes.length < 28 || bytes.toString('ascii', 0, 4) !== 'glTF' ||
      bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.length ||
      bytes.readUInt32LE(16) !== 0x4e4f534a) return bytes;
  const length = bytes.readUInt32LE(12);
  if (length % 4 || length > bytes.length - 28) return bytes;
  let gltf;
  try { gltf = JSON.parse(bytes.toString('utf8', 20, 20 + length)); } catch { return bytes; }
  if (!isBundledAiGirl(gltf)) return bytes;
  const humanBones = gltf.extensions.VRMC_vrm.humanoid?.humanBones;
  const names = ['left', 'right'].flatMap(side => ['UpperLeg', 'LowerLeg', 'Foot', 'Toes'].map(part => side + part));
  const nodes = names.map(name => humanBones?.[name]?.node);
  if (!nodes.every(index => Number.isInteger(index) && gltf.nodes?.[index] && !gltf.nodes[index].matrix)) return bytes;
  const skin = gltf.skins?.find(skin => nodes.every(node => skin.joints.includes(node)));
  const accessor = gltf.accessors?.[skin?.inverseBindMatrices];
  const view = gltf.bufferViews?.[accessor?.bufferView];
  const binary = 28 + length;
  const binaryLength = bytes.readUInt32LE(20 + length);
  if (!skin || accessor?.componentType !== 5126 || accessor.type !== 'MAT4' ||
      !view || view.buffer !== 0 || accessor.sparse ||
      bytes.readUInt32LE(24 + length) !== 0x004e4942 ||
      binaryLength > bytes.length - binary) return bytes;
  const parents = new Map(gltf.nodes.flatMap((node, index) => (node.children ?? []).map(child => [child, index])));
  const local = node => new Matrix4().compose(new Vector3(...(node.translation ?? [0, 0, 0])),
    new Quaternion(...(node.rotation ?? [0, 0, 0, 1])), new Vector3(...(node.scale ?? [1, 1, 1])));
  const rest = new Map();
  for (const index of nodes) {
    const joint = skin.joints.indexOf(index);
    const offset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0) + joint * (view.byteStride ?? 64);
    if (!Number.isSafeInteger(offset) || offset < 0 || joint >= accessor.count || offset < (view.byteOffset ?? 0) ||
        offset + 64 > (view.byteOffset ?? 0) + view.byteLength || offset + 64 > binaryLength) return bytes;
    const values = Array.from({ length: 16 }, (_, i) => bytes.readFloatLE(binary + offset + i * 4));
    const matrix = new Matrix4().fromArray(values);
    if (!values.every(Number.isFinite) || Math.abs(matrix.determinant()) < 1e-10) return bytes;
    rest.set(index, matrix.invert());
  }
  function world(index) {
    const transform = new Matrix4();
    const seen = new Set();
    while (index !== undefined) {
      if (rest.has(index)) return transform.premultiply(rest.get(index));
      if (seen.has(index) || !gltf.nodes[index]) return;
      seen.add(index);
      transform.premultiply(local(gltf.nodes[index]));
      index = parents.get(index);
    }
    return transform;
  }
  let changed = false;
  for (const index of nodes) {
    const node = gltf.nodes[index];
    const parent = world(parents.get(index));
    if (!parent) return bytes;
    const matrix = parent.invert().multiply(rest.get(index));
    // Float32 inverse binds can introduce tiny shear when decomposed to TRS.
    if (local(node).elements.every((value, i) => Math.abs(value - matrix.elements[i]) < 1e-4)) continue;
    const position = new Vector3(), rotation = new Quaternion(), scale = new Vector3();
    matrix.decompose(position, rotation, scale);
    node.translation = position.toArray(); node.rotation = rotation.toArray(); node.scale = scale.toArray();
    changed = true;
  }
  if (!changed) return bytes;
  const json = Buffer.from(JSON.stringify(gltf));
  const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20);
  json.copy(padded);
  const tail = bytes.subarray(20 + length);
  const header = Buffer.from(bytes.subarray(0, 20));
  header.writeUInt32LE(20 + padded.length + tail.length, 8);
  header.writeUInt32LE(padded.length, 12);
  return Buffer.concat([header, padded, tail]);
}

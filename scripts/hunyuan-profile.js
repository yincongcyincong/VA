// Side silhouette check for upright, Y-up Hunyuan VRM 1.0 exports in bind pose.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Heights are fractions of the distance from hips to neck. These review limits
// are specific to the slender Fanren wardrobe, not general anatomy rules.
const levels = { chest: .76, waist: .40, hips: .04 };
const limits = { chest: .98, waist: .9, hips: .85 };

// Intersect faces rather than counting vertices, so remeshing or UV seams do
// not bias the outline. Keep the continuous horizontal span through the spine.
function section(position, indices, y, centerX, epsilon) {
  const spans = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i], b = 3 * indices[i+1], c = 3 * indices[i+2];
    const above = position[a+1] > y;
    if (above === (position[b+1] > y) && above === (position[c+1] > y)) continue;
    const points = [];
    for (const [u, v] of [[a,b], [b,c], [c,a]]) {
      if ((position[u+1] > y) === (position[v+1] > y)) continue;
      const t = (y - position[u+1]) / (position[v+1] - position[u+1]);
      points.push([position[u] + t * (position[v] - position[u]),
        position[u+2] + t * (position[v+2] - position[u+2])]);
    }
    const [[x1,z1], [x2,z2]] = points;
    spans.push({ left: Math.min(x1,x2), right: Math.max(x1,x2), back: Math.min(z1,z2), front: Math.max(z1,z2) });
  }
  const components = [];
  for (const span of spans.sort((a,b) => a.left - b.left)) {
    const prev = components.at(-1);
    if (!prev || span.left > prev.right + epsilon) components.push(span);
    else {
      prev.right = Math.max(prev.right, span.right);
      prev.back = Math.min(prev.back, span.back);
      prev.front = Math.max(prev.front, span.front);
    }
  }
  const torso = components.find(row => row.left < centerX && centerX < row.right);
  if (!torso || !(torso.front > torso.back)) throw new Error('Missing torso section at y=' + y);
  return { width: torso.right - torso.left, depth: torso.front - torso.back };
}

export function measureProfile(position, indices, hips, neck) {
  const height = neck.y - hips.y;
  if (!(height > 0)) throw new Error('Expected an upright rig with neck above hips');
  return Object.fromEntries(Object.entries(levels).map(([name, level]) => {
    const samples = [-.015, 0, .015].map(offset => {
      const t = level + offset;
      return section(position, indices, hips.y + t * height, hips.x + t * (neck.x - hips.x), height * .0001);
    });
    const median = key => samples.map(s => s[key]).sort((a,b) => a-b)[1];
    const depth = median('depth'), width = median('width');
    return [name, { depth, width, ratio: depth / width, relativeDepth: depth / height }];
  }));
}

export function reviewProfile(profile, reference) {
  return Object.keys(levels).filter(name => {
    const row = profile[name];
    if (!Number.isFinite(row.relativeDepth) || !Number.isFinite(row.ratio)) return true;
    if (!reference) return row.ratio > limits[name];
    return row.relativeDepth > reference[name].relativeDepth * 1.08 || row.ratio > reference[name].ratio * 1.08;
  });
}

export async function readProfile(path, meshIndex = 0, primitiveIndex = 0) {
  const bytes = await readFile(path);
  if (bytes.toString('ascii', 0, 4) !== 'glTF') throw new Error('Expected a binary VRM');
  const length = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.toString('utf8', 20, 20 + length));
  const bones = json.extensions?.VRMC_vrm?.humanoid?.humanBones;
  if (!bones?.hips || !bones.neck) throw new Error('Missing VRM 1.0 humanoid');
  if (json.buffers.length !== 1 || json.buffers[0].uri) throw new Error('Expected an embedded GLB buffer');
  // Use the embedded buffer, without opening images or resolving external URLs.
  delete json.images;
  delete json.textures;
  delete json.materials;
  for (const mesh of json.meshes) {
    for (const primitive of mesh.primitives) delete primitive.material;
  }
  const header = Buffer.from(JSON.stringify(json));
  if (header.length > length) throw new Error('GLB JSON does not fit the original chunk');
  bytes.fill(32, 20, 20 + length);
  header.copy(bytes, 20);
  const { scene, parser } = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
  scene.updateMatrixWorld(true);
  const point = async name => (await parser.getDependency('node', bones[name].node)).getWorldPosition(new Vector3());
  let mesh;
  scene.traverse(object => {
    const info = parser.associations.get(object);
    if (object.isMesh && info?.meshes === meshIndex && info.primitives === primitiveIndex) mesh = object;
  });
  if (!mesh) throw new Error('Torso mesh or primitive not found');
  const count = mesh.geometry.attributes.position.count;
  const positions = new Float64Array(count * 3);
  const vertex = new Vector3();
  for (let i = 0; i < count; i++) mesh.getVertexPosition(i, vertex).applyMatrix4(mesh.matrixWorld).toArray(positions, i*3);
  const indices = mesh.geometry.index?.array ?? Uint32Array.from({ length: count }, (_,i) => i);
  return measureProfile(positions, indices, await point('hips'), await point('neck'));
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    reference: { type: 'string' }, mesh: { type: 'string', default: '0' }, primitive: { type: 'string', default: '0' },
  } });
  if (!positionals.length) throw new Error('Usage: node scripts/hunyuan-profile.js [--reference approved.vrm] model.vrm ...');
  const load = path => readProfile(path, Number(values.mesh), Number(values.primitive));
  const ref = values.reference && await load(values.reference);
  for (const file of positionals) {
    const model = await load(file);
    const review = reviewProfile(model, ref);
    console.log(JSON.stringify({ file, model, review }));
    if (review.length) process.exitCode = 1;
  }
}

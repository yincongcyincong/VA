import { readFile } from 'node:fs/promises';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin } from '@pixiv/three-vrm';
import { repairBundledModelLegs } from '../../desktop/vrm-leg-bindings.js';

globalThis.ProgressEvent ??= class extends Event {
  constructor(type, properties) { super(type); Object.assign(this, properties); }
};

// Load the macOS-repaired VRM without a GPU or image decoder.
export async function loadBundledVrmRig(id) {
  const bytes = repairBundledModelLegs(await readFile(new URL(`../../assets/models/ai-girls/${id}/model.vrm`, import.meta.url)));
  const length = bytes.readUInt32LE(12), gltf = JSON.parse(bytes.toString('utf8', 20, 20 + length));
  gltf.buffers[0].uri = 'data:application/octet-stream;base64,' + bytes.subarray(28 + length).toString('base64');
  gltf.materials = gltf.materials.map(material => ({ name: material.name }));
  gltf.images = []; gltf.textures = [];
  delete gltf.extensions.VRMC_vrm.meta.thumbnailImage;
  const asset = await new GLTFLoader().register(parser => new VRMLoaderPlugin(parser)).parseAsync(JSON.stringify(gltf), '');
  return asset.userData.vrm;
}

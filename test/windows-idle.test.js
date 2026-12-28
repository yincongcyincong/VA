import { modelAssets } from './fixtures/model-assets.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Group, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin } from '@pixiv/three-vrm';
import { windowsMotionParameters } from '../desktop/windows-motion-config.js';
import { sampleWindowsMotion, sampleWindowsFeet, windowsMotionForModel } from '../desktop/windows-motion.js';
import { createWindowsRelaxedArms } from '../desktop/windows-relaxed-arms.js';
import { createWindowsFootwork } from '../desktop/windows-dance-motion.js';
import { loadVrmRig } from './fixtures/vrm-rig.mjs';

async function cover() {
  const bytes = await readFile(new URL('../assets/models/VA Cover.vrm', import.meta.url));
  const length = bytes.readUInt32LE(12), json = JSON.parse(bytes.toString('utf8', 20, 20 + length));
  json.buffers[0].uri = 'data:application/octet-stream;base64,' + bytes.subarray(28 + length).toString('base64');
  json.materials = json.materials.map(() => ({})); json.images = []; json.textures = [];
  const asset = await new GLTFLoader().register(parser => new VRMLoaderPlugin(parser)).parseAsync(JSON.stringify(json), '');
  return asset.userData.vrm;
}

test('idle gestures keep both hands below the shoulders and feet planted on actual VRM rigs', async () => {
  const rigs = [await cover()];
  if (modelAssets) rigs.push(await loadVrmRig('02_Claude_V3'), await loadVrmRig('09_MiniMax_V2'));
  for (const vrm of rigs) {
    const root = new Group(); root.add(vrm.scene); root.updateMatrixWorld(true);
    const names = { head: 'head', hips: 'hips', torso: 'spine', chest: 'chest' };
    for (const side of ['right', 'left']) Object.assign(names, { [side + 'Arm']: side + 'UpperArm',
      [side + 'Elbow']: side + 'LowerArm', [side + 'Wrist']: side + 'Hand', [side + 'Leg']: side + 'UpperLeg',
      [side + 'Knee']: side + 'LowerLeg', [side + 'Foot']: side + 'Foot' });
    const rig = Object.fromEntries(Object.entries(names).map(([key, name]) => [key, vrm.humanoid.getNormalizedBoneNode(name)]));
    const relaxed = createWindowsRelaxedArms(rig, root);
    const feet = createWindowsFootwork(rig, root);
    const sides = ['right', 'left'];
    const footAnchors = sides.map(side => rig[side + 'Foot'].getWorldPosition(new Vector3()));
    for (const motion of ['idle-look', 'idle-shift']) {
      const parameters = windowsMotionForModel(windowsMotionParameters(motion), vrm.meta.name);
      for (let frame = 0; frame <= 60; frame++) {
        const progress = frame / 60;
        vrm.humanoid.resetNormalizedPose();
        root.position.set(0, 0, 0);
        const sample = sampleWindowsMotion(parameters, progress * parameters.seconds, parameters.seconds, { armRig: 1 });
        for (const [joint, axes] of Object.entries(sample.rotations)) rig[joint]?.rotation.set(...axes);
        relaxed(motion, false, parameters.relaxedArms);
        const planted = parameters.feet && sampleWindowsFeet(parameters.feet, progress, sample.strength, 1, feet.stance);
        if (planted) { root.position.y = -planted.sink * feet.legLength; feet.apply(planted); }
        vrm.update(0);
        root.updateMatrixWorld(true);
        for (const [index, side] of sides.entries()) {
          const where = vrm.meta.name + ' ' + motion + ' ' + side + ' at frame ' + frame;
          const wrist = rig[side + 'Wrist'].getWorldPosition(new Vector3());
          const shoulder = rig[side + 'Arm'].getWorldPosition(new Vector3());
          assert.ok(wrist.y < shoulder.y, where + ' raised its hand');
          assert.ok(rig[side + 'Foot'].getWorldPosition(new Vector3()).distanceTo(footAnchors[index]) < 1e-6,
            where + ' moved its foot');
        }
      }
    }
  }
});

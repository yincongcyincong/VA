import { modelAssets } from './fixtures/model-assets.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Group, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin } from '@pixiv/three-vrm';
import { windowsMotionParameters } from '../desktop/windows-motion-config.js';
import { sampleWindowsMotion, sampleWindowsFeet, windowsMotionForModel } from '../desktop/windows-motion.js';
import { createWindowsHandGestures } from '../desktop/windows-hand-gestures.js';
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

test('stretch reaches above the head, returns through bent elbows and keeps both feet planted on actual VRM rigs', async () => {
  const rigs = [await cover()];
  if (modelAssets) rigs.push(await loadVrmRig('02_Claude_V3'), await loadVrmRig('09_MiniMax_V2'));
  for (const vrm of rigs) {
    const root = new Group(); root.add(vrm.scene); root.updateMatrixWorld(true);
    const names = { head: 'head', hips: 'hips', torso: 'spine', chest: 'chest' };
    for (const side of ['right', 'left']) Object.assign(names, { [side + 'Arm']: side + 'UpperArm',
      [side + 'Elbow']: side + 'LowerArm', [side + 'Wrist']: side + 'Hand', [side + 'Leg']: side + 'UpperLeg',
      [side + 'Knee']: side + 'LowerLeg', [side + 'Foot']: side + 'Foot' });
    const rig = Object.fromEntries(Object.entries(names).map(([key, name]) => [key, vrm.humanoid.getNormalizedBoneNode(name)]));
    const finger = (side, digit, segment = 'Proximal') => vrm.humanoid.getNormalizedBoneNode(side + digit[0].toUpperCase() + digit.slice(1) + segment);
    const hands = createWindowsHandGestures(rig, root, finger), relaxed = createWindowsRelaxedArms(rig, root);
    const feet = createWindowsFootwork(rig, root), parameters = windowsMotionForModel(windowsMotionParameters('idle-stretch'), vrm.meta.name);
    const footAnchors = ['right', 'left'].map(side => rig[side + 'Foot'].getWorldPosition(new Vector3()));
    const results = [];
    for (let frame = 0; frame <= 120; frame++) {
      const progress = frame / 120;
      vrm.humanoid.resetNormalizedPose(); hands.reset(); root.position.set(0, 0, 0);
      const sample = sampleWindowsMotion(parameters, progress * parameters.seconds, parameters.seconds, { armRig: 1 });
      for (const [joint, axes] of Object.entries(sample.rotations)) rig[joint]?.rotation.set(...axes);
      relaxed('idle-stretch', false, parameters.relaxedArms);
      const planted = sampleWindowsFeet(parameters.feet, progress, sample.strength, 1, feet.stance);
      if (planted) { root.position.y = -planted.sink * feet.legLength; feet.apply(planted); }
      const wristBefore = rig.rightWrist.quaternion.clone();
      hands.apply(parameters.hands, progress * parameters.seconds, sample.strength, progress);
      if (parameters.hands.arms.right.wristWeight === 0) assert.ok(rig.rightWrist.quaternion.angleTo(wristBefore) < 1e-6,
        'a model with fragile hand geometry must retain its original wrist articulation');
      vrm.update(0); root.updateMatrixWorld(true);
      for (const [index, side] of ['right', 'left'].entries()) {
        assert.ok(rig[side + 'Foot'].getWorldPosition(new Vector3()).distanceTo(footAnchors[index]) < 1e-6,
          vrm.meta.name + ': ' + side + ' foot at frame ' + frame + ' moved ' + rig[side + 'Foot'].getWorldPosition(new Vector3()).distanceTo(footAnchors[index]));
      }
      const wrist = rig.rightWrist.getWorldPosition(new Vector3()), elbow = rig.rightElbow.getWorldPosition(new Vector3());
      results.push({ wrist, elbow, head: rig.head.getWorldPosition(new Vector3()) });
    }
    const peak = results[60], returning = results[100];
    assert.ok(peak.wrist.y > peak.head.y + feet.legLength * .10, vrm.meta.name + ': wrists must reach above the head');
    assert.ok(returning.wrist.y < peak.wrist.y - feet.legLength * .12, 'hands must lower before the action ends');
    assert.ok(results[120].wrist.distanceTo(results[0].wrist) < 1e-6, 'the action must return exactly to its initial pose');
    for (let i = 1; i < results.length; i++) assert.ok(results[i].wrist.distanceTo(results[i - 1].wrist) < feet.legLength * .13,
      'no wrist teleport between neighboring frames');
  }
});

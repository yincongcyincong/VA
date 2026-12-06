import { skipRemoteModelTests } from './fixtures/model-assets.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Vector3 } from 'three';
import { actions } from '../desktop/actions.js';
import { resolvePerformanceAction } from '../desktop/performance-config.js';
import { windowsMotionParameters } from '../desktop/windows-motion-config.js';
import { sampleWindowsFeet, sampleWindowsMotion, windowsMotionForModel } from '../desktop/windows-motion.js';
import { createWindowsFootwork } from '../desktop/windows-dance-motion.js';
import { createFootwork } from '../desktop/footwork.js';
import { groundedDanceMotion } from '../desktop/grounded-dance-motion.js';
import { loadVrmRig } from './fixtures/vrm-rig.mjs';

const dances = Object.keys(actions).filter(id => actions[id].category === 'dance');
const smooth = value => { const t = Math.max(0, Math.min(1, value)); return t * t * (3 - 2 * t); };
const world = node => node.getWorldPosition(new Vector3());

for (const platform of ['win32', 'darwin']) test(`Claude calf skin follows its shin and all ${platform} dances keep gentle, grounded steps`, { skip: skipRemoteModelTests }, async t => {
  const vrm = await loadVrmRig('02_Claude_V3', { platform }), root = new Group();
  root.add(vrm.scene); root.updateMatrixWorld(true);
  const names = { hips: 'hips' };
  for (const side of ['left', 'right']) for (const [joint, name] of [['Leg', 'UpperLeg'], ['Knee', 'LowerLeg'], ['Foot', 'Foot']]) names[side + joint] = side + name;
  const rig = Object.fromEntries(Object.entries(names).map(([key, name]) => [key, vrm.humanoid.getNormalizedBoneNode(name)]));
  const footwork = platform === 'win32' ? createWindowsFootwork(rig, root) : createFootwork(rig, root);
  const calves = [], anchors = Object.fromEntries(['left', 'right'].map(side => [side, world(rig[side + 'Foot'])]));
  for (const side of ['left', 'right']) {
    const ankle = world(rig[side + 'Foot']), knee = world(rig[side + 'Knee']);
    let count = 0;
    vrm.scene.traverse(mesh => {
      if (!mesh.isSkinnedMesh) return;
      const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
      if (!skinIndex) return;
      for (let i = 0; i < position.count; i++) {
        const point = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
        const fraction = (point.y - ankle.y) / (knee.y - ankle.y), center = ankle.clone().lerp(knee, fraction);
        if (fraction < .45 || fraction > .78 || Math.hypot(point.x - center.x, point.z - center.z) > footwork.legLength * .085) continue;
        let shin = 0, pelvis = 0;
        for (let slot = 0; slot < 4; slot++) {
          const bone = mesh.skeleton.bones[skinIndex.getComponent(i, slot)], weight = skinWeight.getComponent(i, slot);
          if (bone === vrm.humanoid.getRawBoneNode(side + 'LowerLeg')) shin += weight;
          if (bone === vrm.humanoid.getRawBoneNode('hips')) pelvis += weight;
        }
        assert.ok(shin > .99 && pelvis < 1e-5, `${side} exposed calf must not stay attached to the pelvis`);
        calves.push({ mesh, i, bone: vrm.humanoid.getRawBoneNode(side + 'LowerLeg'), local: point.applyMatrix4(vrm.humanoid.getRawBoneNode(side + 'LowerLeg').matrixWorld.clone().invert()) });
        count++;
      }
    });
    assert.ok(count >= 15, 'include actual exposed calf vertices on both sides');
  }
  const maximumLift = { left: 0, right: 0 };
  let maximumBend = 0, supportBend = 0, contactError = 0, worstContact;
  for (const id of dances) for (let frame = 1; frame < 96; frame++) {
    const progress = frame / 96;
    vrm.humanoid.resetNormalizedPose(); root.position.set(0, 0, 0); root.rotation.set(0, 0, 0);
    let feet, yaw;
    if (platform === 'win32') {
      const config = windowsMotionForModel(windowsMotionParameters(id), 'Claude');
      const sampled = sampleWindowsMotion(config, progress * config.seconds, config.seconds);
      for (const [joint, angles] of Object.entries(sampled.rotations)) rig[joint]?.rotation.set(...angles);
      feet = sampleWindowsFeet(config.feet, progress, sampled.strength, 1, footwork.stance); yaw = sampled.yaw;
    } else {
      const action = resolvePerformanceAction(actions[id], { modelKey: 'builtin:Claude' }), elapsed = action.seconds * progress;
      const [entry, exit] = action.animation.blend ?? [.62, .72];
      const strength = smooth(elapsed / Math.min(entry, action.seconds / 3)) * smooth((action.seconds - elapsed) / Math.min(exit, action.seconds / 3));
      const pose = groundedDanceMotion(id, elapsed, strength, action.animation.strideScale ?? 1, footwork.stance, action.animation, action.seconds);
      feet = pose.feet; yaw = pose.yaw;
      for (const [joint, angles] of Object.entries(pose.offsets ?? {})) rig[joint]?.rotation.set(...angles);
    }
    assert.ok(feet, `${id} must keep real leg participation`);
    root.position.set(feet.shift * footwork.legLength, -feet.sink * footwork.legLength, feet.advance * footwork.legLength);
    root.rotation.y = yaw; footwork.apply(feet); vrm.update(0); root.updateMatrixWorld(true);
    for (const side of ['left', 'right']) {
      const [hip, knee, ankle] = ['Leg', 'Knee', 'Foot'].map(joint => world(rig[side + joint]));
      const bend = knee.clone().sub(hip).angleTo(ankle.clone().sub(knee)) * 180 / Math.PI;
      maximumBend = Math.max(maximumBend, bend);
      if (feet[side][1] < .001) supportBend = Math.max(supportBend, bend);
      maximumLift[side] = Math.max(maximumLift[side], ankle.y - anchors[side].y);
      const target = platform === 'win32' && feet.constraints.mode === 'turn'
        ? anchors[side].clone().applyAxisAngle(new Vector3(0, 1, 0), feet.heading[side]).add(new Vector3(0, feet[side][1] * footwork.legLength, 0))
        : anchors[side].clone().addScaledVector(new Vector3(...feet[side].slice(0, 3)), footwork.legLength);
      const error = ankle.distanceTo(target) / footwork.legLength;
      if (error > contactError) { contactError = error; worstContact = { id, progress, side }; }
    }
    for (const { mesh, i, bone, local } of calves) {
      const actual = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
      assert.ok(actual.distanceTo(local.clone().applyMatrix4(bone.matrixWorld)) < footwork.legLength * 1e-4,
        `${id}: calf surface folded away from its shin`);
    }
  }
  assert.ok(maximumBend < (platform === 'win32' ? 35.1 : 42), 'knees must not fold into a deep squat');
  assert.ok(supportBend < (platform === 'win32' ? 20 : 39), 'support leg must remain gently bent');
  assert.ok(Object.values(maximumLift).every(height => height > footwork.legLength * .004), 'both feet must still lift');
  // The limb solver reserves 0.5% reach; keep retargeting error below 1% of a leg.
  assert.ok(contactError < .01, 'foot contact error ' + contactError + ': ' + JSON.stringify(worstContact));
  t.diagnostic(`max knee ${maximumBend.toFixed(1)}°, support ${supportBend.toFixed(1)}°, contact error ${contactError.toFixed(5)} leg lengths`);
});

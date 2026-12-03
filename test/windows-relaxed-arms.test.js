import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Vector3 } from 'three';
import { createWindowsRelaxedArms } from '../desktop/windows-relaxed-arms.js';
import { windowsMotionParameters } from '../desktop/windows-motion-config.js';

function fixture(bindDrop = 0) {
  const torso = new Group();
  torso.rotation.set(.04, .3, -.02);
  const rig = {};
  for (const [side, sign] of [['right', -1], ['left', 1]]) {
    const upper = new Group(), lower = new Group(), hand = new Group();
    torso.add(upper); upper.add(lower); lower.add(hand);
    upper.position.set(sign * .2, 1.3, 0);
    lower.position.set(sign * .27 * Math.cos(bindDrop), -.27 * Math.sin(bindDrop), 0);
    hand.position.set(sign * .24 * Math.cos(bindDrop), -.24 * Math.sin(bindDrop), 0);
    upper.rotation.set(-.25, .1, -sign * 1.1);
    lower.rotation.set(.03, -.16 * sign, .04);
    rig[side + 'Arm'] = upper; rig[side + 'Elbow'] = lower; rig[side + 'Wrist'] = hand;
  }
  const apply = createWindowsRelaxedArms(rig, torso);
  return { rig, apply: (motion, speaking) => apply(motion, speaking, windowsMotionParameters(motion).relaxedArms), torso };
}

test('Windows idle arms form an open A-pose in body coordinates on different bind poses', () => {
  for (const angle of [0, Math.PI / 5]) {
    const { rig, apply, torso } = fixture(angle);
    apply('idle');
    for (const side of ['right', 'left']) {
      const shoulder = torso.worldToLocal(rig[side + 'Arm'].getWorldPosition(new Vector3()));
      const elbow = torso.worldToLocal(rig[side + 'Elbow'].getWorldPosition(new Vector3()));
      const wrist = torso.worldToLocal(rig[side + 'Wrist'].getWorldPosition(new Vector3()));
      const sign = side === 'right' ? -1 : 1;
      const opening = Math.atan2(sign * (wrist.x - shoulder.x), shoulder.y - wrist.y);
      assert.ok(opening > Math.PI / 6 && opening < Math.PI / 4, 'arms open 30–45 degrees from vertical');
      assert.ok(Math.abs(wrist.z - shoulder.z) < 1e-8);
      assert.ok(Math.abs(shoulder.distanceTo(elbow) - .27) < 1e-8);
      assert.ok(Math.abs(elbow.distanceTo(wrist) - .24) < 1e-8);
      assert.ok(elbow.clone().sub(shoulder).normalize().dot(wrist.clone().sub(elbow).normalize()) > .999);
    }
    const rotations = Object.values(rig).map(bone => bone.quaternion.clone());
    for (let frame = 0; frame < 60; frame++) apply('idle');
    Object.values(rig).forEach((bone, i) => assert.ok(bone.quaternion.angleTo(rotations[i]) < 1e-7));
  }
});

test('Windows rest correction preserves deliberate actions and speaking gestures', () => {
  for (const [motion, speaking] of [['wave', false], ['dance-side', false], ['pose', false], ['idle', true]]) {
    const { rig, apply } = fixture();
    const rotations = Object.values(rig).map(bone => bone.quaternion.clone());
    apply(motion, speaking);
    Object.values(rig).forEach((bone, index) => assert.ok(bone.quaternion.angleTo(rotations[index]) < 1e-7));
  }
});

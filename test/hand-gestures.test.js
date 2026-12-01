import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Quaternion, Vector3 } from 'three';
import { armBindDrop, createHandGestures } from '../desktop/hand-gestures.js';

function armsFixture(withTwist = false) {
  const root = new Group();
  const rig = {};
  const fingers = {};
  const joint = (parent, x, y) => {
    const child = new Group();
    child.position.set(x, y, 0);
    parent.add(child);
    return child;
  };
  rig.head = joint(root, 0, 1.52);
  for (const [side, sign] of [['right', -1], ['left', 1]]) {
    const upper = joint(root, sign * .2, 1.25);
    const elbow = joint(upper, sign * .25, 0);
    const wristParent = withTwist ? joint(elbow, sign * .11, 0) : elbow;
    if (withTwist) wristParent.rotation.x = .46 * sign;
    const wrist = joint(wristParent, sign * (withTwist ? .11 : .22), 0);
    rig[side + 'Arm'] = upper;
    rig[side + 'Elbow'] = elbow;
    rig[side + 'Wrist'] = wrist;
    fingers[side] = { index: joint(wrist, sign * .08, .025), middle: joint(wrist, sign * .08, 0), little: joint(wrist, sign * .07, -.025) };
    fingers[side].indexTip = joint(fingers[side].index, sign * .03, 0);
  }
  return { rig, fingers, ...createHandGestures(rig, root, (side, finger, segment) =>
    segment === 'Intermediate' ? fingers[side][finger + 'Tip'] : fingers[side][finger]) };
}

test('wave raises the wrist and keeps the palm facing the viewer', () => {
  const { rig, apply } = armsFixture();
  apply('wave', .6, 1);
  const wrist = rig.rightWrist.getWorldPosition(new Vector3());
  const palm = new Vector3(0, 0, 1).applyQuaternion(rig.rightWrist.getWorldQuaternion(new Quaternion()));
  assert.ok(wrist.y > 1.4);
  assert.ok(wrist.z > .1);
  assert.ok(palm.z > .98);
});

test('procedural arm motion compensates for an A-pose bind angle', () => {
  const upper = new Group();
  const elbow = new Group();
  upper.add(elbow);
  elbow.position.set(1, 0, 0);
  assert.equal(armBindDrop(upper, elbow), 0);
  elbow.position.set(1, -1, 0);
  assert.ok(Math.abs(armBindDrop(upper, elbow) - Math.PI / 4) < 1e-6);
});

test('heart brings both wrists in front of and near the center of the chest', () => {
  const { rig, fingers, apply, reset } = armsFixture();
  apply('pose-heart', 1, 1);
  const right = rig.rightWrist.getWorldPosition(new Vector3());
  const left = rig.leftWrist.getWorldPosition(new Vector3());
  assert.ok(right.z > .23 && left.z > .23);
  assert.ok(right.x < 0 && left.x > 0 && left.x - right.x < .2);
  assert.ok(Math.abs(left.y - right.y) < .001);
  const neutral = new Quaternion();
  assert.ok(fingers.right.indexTip.quaternion.angleTo(neutral) > .6);
  reset();
  assert.ok(fingers.right.indexTip.quaternion.angleTo(neutral) < .001);
});

test('a kiss starts at the mouth and moves outward in front of the body', () => {
  const { rig, apply } = armsFixture();
  apply('kiss', .8, 1);
  const near = rig.rightWrist.getWorldPosition(new Vector3());
  assert.ok(Math.abs(near.x) < .1 && near.z > .1 && near.y > 1.4);
  apply('kiss', 1.9, 1);
  const outward = rig.rightWrist.getWorldPosition(new Vector3());
  assert.ok(outward.x < near.x - .25 && outward.z > .15);
});

test('dance hands follow the forearm through sweeping poses on both sides', () => {
  const { rig, fingers, apply } = armsFixture(true);
  for (const [side, sign] of [['right', -1], ['left', 1]]) {
    rig[side + 'Arm'].rotation.set(.4, sign * .25, -.6 * sign);
    rig[side + 'Elbow'].rotation.set(0, sign * .3, .7 * sign);
    rig[side + 'Wrist'].rotation.set(1, -.85, .8 * sign);
  }
  apply('dance-step-touch', 1.1, 1);
  for (const side of ['right', 'left']) {
    const wrist = rig[side + 'Wrist'].getWorldPosition(new Vector3());
    const forearm = wrist.clone().sub(rig[side + 'Elbow'].getWorldPosition(new Vector3())).normalize();
    const hand = fingers[side].middle.getWorldPosition(new Vector3()).sub(wrist).normalize();
    assert.ok(hand.angleTo(forearm) < .20, side);
    assert.ok(rig[side + 'Wrist'].quaternion.angleTo(new Quaternion()) < .22, side);
  }
});

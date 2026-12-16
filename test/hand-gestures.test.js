import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Quaternion, Vector3 } from 'three';
import { armBindDrop, createHandGestures } from '../desktop/hand-gestures.js';
import { createWindowsHandGestures } from '../desktop/windows-hand-gestures.js';
import { compilePerformance, resolvePerformanceAction } from '../desktop/performance-config.js';

const { actions } = compilePerformance({});

function armsFixture(withTwist = false, options) {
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
    const shoulder = joint(root, sign * .08, 1.25);
    const upper = joint(shoulder, sign * .12, 0);
    const elbow = joint(upper, sign * .25, 0);
    const wristParent = withTwist ? joint(elbow, sign * .11, 0) : elbow;
    if (withTwist) wristParent.rotation.x = .46 * sign;
    const wrist = joint(wristParent, sign * (withTwist ? .11 : .22), 0);
    rig[side + 'Shoulder'] = shoulder;
    rig[side + 'Arm'] = upper;
    rig[side + 'Elbow'] = elbow;
    rig[side + 'Wrist'] = wrist;
    fingers[side] = { index: joint(wrist, sign * .08, .025), middle: joint(wrist, sign * .08, 0), little: joint(wrist, sign * .07, -.025) };
    fingers[side].indexTip = joint(fingers[side].index, sign * .03, 0);
  }
  const createGestures = options?.windows ? createWindowsHandGestures : createHandGestures;
  const gestures = createGestures(rig, root, (side, finger, segment) =>
    segment === 'Intermediate' ? fingers[side][finger + 'Tip'] : fingers[side][finger]);
  return { root, rig, fingers, gestures, ...gestures, apply(id, elapsed, strength) {
    const { animation, seconds } = resolvePerformanceAction(actions[id], {
      modelKey: options?.cover ? 'builtin:VA 封面角色' : undefined,
    });
    gestures.apply(animation.hand, elapsed, strength, seconds);
  } };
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

test('the cover waves with a low elbow, a forward palm and a wrist aligned to the forearm', () => {
  for (const time of [.45, .6, .72, 1.05]) {
    const { rig, fingers, apply } = armsFixture(false, { cover: true });
    apply('wave', time, 1);
    const upper = rig.rightArm.getWorldPosition(new Vector3());
    const elbow = rig.rightElbow.getWorldPosition(new Vector3());
    const wrist = rig.rightWrist.getWorldPosition(new Vector3());
    const palm = new Vector3(0, 0, 1).applyQuaternion(rig.rightWrist.getWorldQuaternion(new Quaternion()));
    const middle = fingers.right.middle.getWorldPosition(new Vector3());
    assert.ok(elbow.y < upper.y - .04 && wrist.y > upper.y + .14);
    assert.ok(wrist.z > upper.z + .14 && palm.z > .90);
    assert.ok(middle.sub(wrist).angleTo(wrist.clone().sub(elbow)) < .09);
    assert.ok(Math.abs(rig.rightShoulder.rotation.z + .045) < 1e-6);
    assert.equal(rig.leftShoulder.rotation.z, 0);
  }
});

test('the cover maintains elbow flex and forward reach during a turning dance', () => {
  const { root, rig, apply } = armsFixture(false, { cover: true });
  root.rotation.y = 1.8;
  for (const [side, sign] of [['right', -1], ['left', 1]]) rig[side + 'Arm'].rotation.y = sign * .43;
  apply('dance-arm-wave', 1.2, 1);
  for (const side of ['right', 'left']) {
    const bone = part => root.worldToLocal(rig[side + part].getWorldPosition(new Vector3()));
    const upper = bone('Arm');
    const elbow = bone('Elbow');
    const wrist = bone('Wrist');
    assert.ok(wrist.z - upper.z > .03, side);
    assert.ok(elbow.clone().sub(upper).angleTo(wrist.clone().sub(elbow)) > .45, side);
  }
});

test('the cover relaxes a lowered dance arm and keeps its hand aligned with the forearm', () => {
  const { rig, fingers, apply } = armsFixture(false, { cover: true });
  rig.rightArm.rotation.z = .88;
  apply('dance-side', 1.2, 1);
  const palm = rig.rightWrist.getWorldPosition(new Vector3());
  const elbow = rig.rightElbow.getWorldPosition(new Vector3());
  const upperArm = elbow.clone().sub(rig.rightArm.getWorldPosition(new Vector3()));
  const forearm = palm.clone().sub(elbow);
  const hand = fingers.right.middle.getWorldPosition(new Vector3()).sub(palm);
  const flex = upperArm.angleTo(forearm);
  assert.ok(flex > .12 && flex < .37);
  assert.ok(hand.angleTo(forearm) < .09);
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

test('heart distributes the wrist roll along both sleeves without moving the hands', () => {
  const rest = new Quaternion();
  for (const strength of [0, .5, 1]) {
    const original = armsFixture();
    const adjusted = armsFixture();
    for (const avatar of [original, adjusted]) avatar.apply('pose-heart', 1, strength);
    if (strength) adjusted.stabilizeWrists(strength);
    for (const side of ['right', 'left']) {
      const before = original.rig[side + 'Wrist'];
      const after = adjusted.rig[side + 'Wrist'];
      assert.ok(after.getWorldPosition(new Vector3()).distanceTo(before.getWorldPosition(new Vector3())) < 1e-6);
      assert.ok(after.getWorldQuaternion(new Quaternion()).angleTo(before.getWorldQuaternion(new Quaternion())) < 1e-6);
      if (strength > 0) assert.ok(after.quaternion.angleTo(rest) < before.quaternion.angleTo(rest));
    }
  }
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

test('equivalent dance settings produce the same wrist pose on both platforms', () => {
  const mac = armsFixture(true), win = armsFixture(true, { windows: true });
  const common = { frequency: 3, phase: .4, flex: .25 };
  mac.gestures.apply({ ...common, mode: 'follow', roll: .6, restFlex: -.1 }, .7, .8);
  win.gestures.apply({ ...common, kind: 'dance', forearmRoll: .6, bias: -.1 }, .7, .8);
  mac.stabilizeWrists(.5);
  win.stabilizeWrists(.4);
  for (const side of ['right', 'left']) {
    for (const joint of ['Elbow', 'Wrist']) {
      const rotation = mac.rig[side + joint].quaternion;
      assert.ok(rotation.angleTo(new Quaternion()) > .01);
      assert.ok(rotation.angleTo(win.rig[side + joint].quaternion) < 1e-7);
    }
  }
});

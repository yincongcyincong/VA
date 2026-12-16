import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Quaternion, Vector3 } from 'three';
import { actions, danceActions } from '../desktop/actions.js';
import { groundedDanceMotion } from '../desktop/grounded-dance-motion.js';
import { createWindowsFootwork } from '../desktop/windows-dance-motion.js';
import { windowsMotionParameters } from '../desktop/windows-motion-config.js';
import { sampleWindowsMotion, sampleWindowsFeet } from '../desktop/windows-motion.js';

const parameters = Object.fromEntries(Object.keys(actions).map(id => [id, windowsMotionParameters(id)]));
function windowsDanceMotion(action, time, strength, stride = 1, stance) {
  const profile = parameters[action];
  const sample = sampleWindowsMotion(profile, time, profile.seconds, { strength });
  const feet = sampleWindowsFeet(profile.feet, sample.inputs.progress, strength, stride, stance);
  return { ...sample, feet };
}

function fixture() {
  const body = new Group(), hips = new Group();
  hips.position.y = .9; body.add(hips);
  const rig = { hips };
  for (const [side, sign] of [['right', -1], ['left', 1]]) {
    const upper = new Group(), knee = new Group(), foot = new Group();
    hips.add(upper); upper.add(knee); knee.add(foot);
    upper.position.x = sign * .1; knee.position.y = -.45; foot.position.y = -.45;
    rig[side + 'Leg'] = upper; rig[side + 'Knee'] = knee; rig[side + 'Foot'] = foot;
  }
  const anchors = Object.fromEntries(['right', 'left'].map(side => [side, rig[side + 'Foot'].getWorldPosition(new Vector3())]));
  return { body, hips, rig, anchors, footwork: createWindowsFootwork(rig, body) };
}

test('every Windows dance includes both legs, maintains support, and removes free root drift', () => {
  for (const action of ['dance', ...danceActions]) {
    let rightLift = 0, leftLift = 0;
    for (let time = 0; time <= actions[action].seconds; time += .017) {
      const pose = windowsDanceMotion(action, time, 1);
      assert.ok(pose.feet, action);
      assert.deepEqual(pose.position.slice(0, 2), [0, 0], action);
      assert.ok(Math.min(pose.feet.right[1], pose.feet.left[1]) < 1e-8, action + ' needs a planted foot');
      assert.ok(pose.feet.sink >= .035 && pose.feet.sink < .1, action);
      rightLift = Math.max(rightLift, pose.feet.right[1]);
      leftLift = Math.max(leftLift, pose.feet.left[1]);
    }
    assert.ok(rightLift > .05 && leftLift > .05, action + ' must visibly lift both legs with smaller steps');
  }
});

test('Windows dance IK locks foot contacts in scene coordinates while hips shift and rotate', () => {
  for (const action of ['dance', ...danceActions]) {
    const { body, hips, rig, anchors, footwork } = fixture();
    let maximumKneeBend = 0;
    for (let time = .01; time < actions[action].seconds; time += .025) {
      const pose = windowsDanceMotion(action, time, 1, 1, footwork.stance);
      body.position.set(pose.feet.shift * footwork.legLength, -pose.feet.sink * footwork.legLength, pose.feet.advance * footwork.legLength);
      body.rotation.y = pose.yaw;
      hips.rotation.set(...(pose.rotations.hips ?? [0, 0, 0]));
      for (const side of ['right', 'left']) {
        rig[side + 'Leg'].rotation.set(0, 0, 0); rig[side + 'Knee'].rotation.set(0, 0, 0);
      }
      footwork.apply(pose.feet);
      for (const side of ['right', 'left']) {
        const target = new Vector3(...pose.feet[side].slice(0, 3)).multiplyScalar(footwork.legLength).add(anchors[side]);
        const actual = rig[side + 'Foot'].getWorldPosition(new Vector3());
        assert.ok(actual.distanceTo(target) < .001, action + ' ' + side + ' contact drift: ' + actual.distanceTo(target));
        maximumKneeBend = Math.max(maximumKneeBend, rig[side + 'Knee'].quaternion.angleTo(new Quaternion()));
      }
    }
    assert.ok(maximumKneeBend > .25, action + ' needs visible knee motion');
  }
});

test('Windows turns change foot headings only during steps and finish facing forward', () => {
  const duration = actions['dance-spin'].seconds;
  const previous = {};
  for (let time = 0; time < duration; time += .01) {
    const pose = windowsDanceMotion('dance-spin', time, 1);
    for (const side of ['right', 'left']) {
      const foot = pose.feet[side], heading = pose.feet.heading[side];
      if (foot[1] === 0 && previous[side]?.planted) assert.equal(heading, previous[side].heading);
      previous[side] = { planted: foot[1] === 0, heading };
    }
  }
  const final = windowsDanceMotion('dance-spin', duration, 1);
  assert.equal(final.yaw, Math.PI * 2);
  for (const side of ['right', 'left']) {
    assert.ok(Math.hypot(...final.feet[side].slice(0, 3)) < 1e-8);
    assert.equal(final.feet.heading[side], Math.PI * 2);
  }
});

test('Windows turns rotate the actual asymmetric foot anchors around the model pivot', () => {
  const { body, rig } = fixture();
  body.position.set(2, 0, -1);
  rig.rightFoot.position.z = -.07;
  rig.leftFoot.position.z = .13;
  const pivot = body.getWorldPosition(new Vector3());
  const anchors = Object.fromEntries(['right', 'left'].map(side => [side, rig[side + 'Foot'].getWorldPosition(new Vector3())]));
  const footwork = createWindowsFootwork(rig, body);
  const pose = windowsDanceMotion('dance-spin', actions['dance-spin'].seconds * .2, 1, 1, footwork.stance);
  body.position.set(pivot.x, pivot.y - pose.feet.sink * footwork.legLength, pivot.z);
  body.rotation.y = pose.yaw;
  footwork.apply(pose.feet);
  for (const side of ['right', 'left']) {
    const expected = anchors[side].clone().sub(pivot)
      .applyAxisAngle(new Vector3(0, 1, 0), pose.feet.heading[side]).add(pivot);
    expected.y += pose.feet[side][1] * footwork.legLength;
    const actual = rig[side + 'Foot'].getWorldPosition(new Vector3());
    assert.ok(actual.distanceTo(expected) < .001, side + ' lost its actual rest anchor');
  }
});

test('side steps share contacts while stride scales foot pitch only on the grounded VRM path', () => {
  const id = 'dance-side', progress = 1 / 32;
  const mac = groundedDanceMotion(id, actions[id].seconds * progress, 1, .5).feet;
  const win = sampleWindowsFeet(parameters[id].feet, progress, 1, .5);
  assert.deepEqual(mac.right, [-.02625, .035625, 0, .06]);
  assert.deepEqual(win.right, [-.02625, .035625, 0, .09]);
  assert.deepEqual(mac.left, [0, 0, 0, 0]);
  assert.deepEqual(win.left, mac.left);
  assert.equal(win.shift, mac.shift);
  assert.equal(win.sink, mac.sink);
});

test('Windows track overrides keep the other foot and leave later playback unchanged', () => {
  const original = parameters['dance-side'].feet;
  const custom = windowsMotionParameters('dance-side', {
    feet: { track: { right: [[0, 0, 0], [-.2, 0, 0], [0, 0, 0]] } },
  }).feet;
  const step = feet => sampleWindowsFeet(feet, 1 / 16, 1);
  assert.equal(step(custom).right[0], -.2);
  assert.deepEqual(custom.track.left, original.track.left);
  assert.equal(step(windowsMotionParameters('dance-side').feet).right[0], -.105);
});

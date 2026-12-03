import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bone, Group } from 'three';
import { danceMotion } from '../desktop/dance-motion.js';
import { createSkirtMotion } from '../desktop/garment-motion.js';
import { compilePerformance, resolvePerformanceAction } from '../desktop/performance-config.js';

function rigFixture(name) {
  const scene = new Group();
  const bones = {};
  function add(name, parent, x, y, z = 0) {
    const bone = new Bone();
    bone.name = name;
    bone.position.set(x, y, z);
    parent.add(bone);
    bones[name] = bone;
    return bone;
  }
  const hips = add('hips', scene, 0, 1, 0);
  for (const [side, sign] of [['left', 1], ['right', -1]]) {
    const thigh = add(side + 'UpperLeg', hips, .15 * sign, 0);
    add(side + 'LowerLeg', thigh, 0, -.4);
    const elbow = add(side + 'LowerArm', hips, .35 * sign, .5);
    add(side + 'Hand', elbow, .27 * sign, 0);
  }
  const find = name => bones[name];
  return { scene, bones, add, meta: { name }, humanoid: { getRawBoneNode: find, getNormalizedBoneNode: find } };
}

test('forward leg lift moves the front skirt chains and leaves the rear in place', () => {
  const rig = rigFixture('DeepSeek');
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4;
    rig.add(`Skirt_0${i}_01`, rig.bones.hips, Math.sin(angle) * .15, 0, Math.cos(angle) * .15);
  }
  const follow = createSkirtMotion(rig);
  rig.bones.leftUpperLeg.rotation.x = -.65;
  follow(.1, true);
  const front = rig.bones.Skirt_00_01;
  const rear = rig.bones.Skirt_04_01;
  assert.ok(front.rotation.x < -.08 && front.rotation.x > -.28);
  assert.ok(Math.abs(rear.rotation.x) < 1e-6);
  follow(.5, false);
  assert.ok(Math.abs(front.rotation.x) < .001);
});

test('fitted skirts use shorter dance steps while keeping the same upper-body movement', () => {
  const action = 'dance-knee-lift';
  const { actions } = compilePerformance({});
  const animationFor = (id, name) => resolvePerformanceAction(actions[id], { modelKey: 'builtin:' + name }).animation;
  const { feet: normal, ...normalPose } = danceMotion(action, .4, 1);
  for (const name of ['MiniMax', '豆包']) {
    const animation = animationFor(action, name);
    const { feet, ...pose } = danceMotion(action, .4, 1, animation.strideScale, undefined, animation);
    assert.ok(feet.right[1] > 0 && feet.right[1] < normal.right[1] * .5);
    assert.ok(feet.right[2] > 0 && feet.right[2] < normal.right[2] * .5);
    assert.deepEqual(pose, normalPose);
  }
  assert.equal(animationFor(action, 'Claude').strideScale ?? 1, 1);
  assert.equal(animationFor('dance-front-back', '豆包').strideScale ?? 1, 1);
});

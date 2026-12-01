import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bone, BufferGeometry, Float32BufferAttribute, Group, Skeleton, SkinnedMesh, Uint16BufferAttribute } from 'three';
import { danceMotion } from '../desktop/dance-motion.js';
import { createSkirtMotion, garmentFootworkScale, stabilizeGarmentWeights } from '../desktop/garment-motion.js';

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

test('garment weight correction anchors loose cloth and preserves leg and hand movement', () => {
  const rig = rigFixture('GPT');
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([
    0, .82, .24, .15, .82, .03, .56, 1.24, 0, .70, 1.5, 0,
  ], 3));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 3, 0, 0, 0, 3, 0, 0, 0], 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute([.75, .25, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  const mesh = new SkinnedMesh(geometry);
  rig.scene.add(mesh);
  mesh.bind(new Skeleton([rig.bones.hips, rig.bones.leftUpperLeg, rig.bones.leftLowerArm, rig.bones.leftHand]));
  stabilizeGarmentWeights(rig);
  const { skinIndex, skinWeight } = geometry.attributes;
  assert.deepEqual([0, 1, 2, 3].map(i => skinIndex.getX(i)), [0, 1, 2, 3]);
  for (let i = 0; i < 4; i++) {
    assert.ok(Math.abs(skinWeight.getX(i) + skinWeight.getY(i) + skinWeight.getZ(i) + skinWeight.getW(i) - 1) < 1e-6);
  }
  assert.equal(skinWeight.getX(0), 1);
});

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

test('MiniMax adds clearance to the front hem without moving the legs, waist or rear panel', () => {
  const rig = rigFixture('MiniMax');
  const geometry = new BufferGeometry();
  const vertices = new Float32BufferAttribute([
    .15, .72, .08, .15, .72, .03, .15, .72, -.08, .15, .98, .08, .15, .55, .08,
  ], 3);
  geometry.setAttribute('position', vertices);
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute([
    0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  ], 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(
    [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4,
  ));
  const mesh = new SkinnedMesh(geometry);
  rig.scene.add(mesh);
  mesh.bind(new Skeleton([rig.bones.hips, rig.bones.leftUpperLeg]));
  const original = vertices.array.slice();
  stabilizeGarmentWeights(rig);
  assert.ok(vertices.getZ(0) > original[2] + .05);
  assert.deepEqual(vertices.array.slice(3), original.slice(3));
  assert.equal(geometry.boundingBox.max.z, vertices.getZ(0));
});

test('fitted skirts use shorter dance steps while keeping the same upper-body movement', () => {
  const action = 'dance-knee-lift';
  const { feet: normal, ...normalPose } = danceMotion(action, .4, 1);
  for (const name of ['MiniMax', '豆包']) {
    const scale = garmentFootworkScale({ meta: { name } }, action);
    const { feet, ...pose } = danceMotion(action, .4, 1, scale);
    assert.ok(feet.right[1] > 0 && feet.right[1] < normal.right[1] * .5);
    assert.ok(feet.right[2] > 0 && feet.right[2] < normal.right[2] * .5);
    assert.deepEqual(pose, normalPose);
  }
  assert.equal(garmentFootworkScale({ meta: { name: 'Claude' } }, action), 1);
  assert.equal(garmentFootworkScale({ meta: { name: '豆包' } }, 'dance-front-back'), 1);
  assert.equal(garmentFootworkScale(undefined, action), 1);
});

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { BoxGeometry, Vector3 } from 'three';
import { measureProfile, readProfile, reviewProfile } from '../scripts/hunyuan-profile.js';
import { modelAssets, skipRemoteModelTests } from './fixtures/model-assets.mjs';

function fixture(depth, scale = 1, offset = 0) {
  // Only the top and bottom have vertices. Every measurement must interpolate.
  const trunk = new BoxGeometry(1, 2, depth).translate(0, .5, 0);
  const arm = new BoxGeometry(.25, 2, 2).translate(.9, .5, 0);
  const vertices = [], indices = [];
  for (const mesh of [arm, trunk]) {
    mesh.scale(scale, scale, scale).translate(offset, 0, 0);
    const base = vertices.length / 3;
    for (const i of mesh.index.array) indices.push(i + base);
    vertices.push(...mesh.attributes.position.array);
  }
  return measureProfile(vertices, indices, new Vector3(offset, 0, 0), new Vector3(offset, scale, 0));
}

test('Hunyuan profile ignores separated arms and is invariant under uniform scaling', () => {
  const original = fixture(.75);
  const larger = fixture(.75, 2, -4);
  assert.equal(original.chest.width, 1);
  assert.equal(original.waist.depth, .75);
  assert.equal(larger.hips.ratio, .75);
  assert.deepEqual(reviewProfile(larger, original), []);
});

test('Hunyuan profile flags thick sections and growth relative to a matching outfit', () => {
  const original = fixture(.70);
  assert.deepEqual(reviewProfile(fixture(.8)), []);
  assert.deepEqual(reviewProfile(fixture(.8), original), ['chest', 'waist', 'hips']);
  assert.deepEqual(reviewProfile(fixture(1.1)), ['chest', 'waist', 'hips']);
  assert.deepEqual(reviewProfile(fixture(.875)), ['hips']);
  assert.throws(() => measureProfile([], [], { y: 0 }, { y: 1 }), /Missing torso/);
});

test('Lu Furen body primitive matches the VA-models profile after separating the hair and robe back', { skip: skipRemoteModelTests }, async () => {
  const profile = await readProfile(join(modelAssets, 'assets/models/lu-furen/Lu-Furen.vrm'));
  assert.deepEqual(reviewProfile(profile), []);
  for (const [key, target] of Object.entries({ chest: .725, waist: .630, hips: .690 })) {
    assert.ok(Math.abs(profile[key].ratio - target) < .04, key + ' depth/width: ' + profile[key].ratio);
  }
});

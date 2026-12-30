import test from 'node:test';
import assert from 'node:assert/strict';
import { fitSpringCollisions } from '../desktop/vrm-hair.js';

test('spring collision scale is applied once to shared shapes and once per joint', () => {
  const shape = { radius: 0.0625 };
  const joints = new Set([1, 2, 3].map(() => ({
    settings: { hitRadius: 0.015625, stiffness: 1, gravityPower: 0.12 },
    colliderGroups: [{ colliders: [{ shape }] }]
  })));
  let resets = 0;
  fitSpringCollisions({ joints, reset() { resets++; } }, 16);
  assert.equal(shape.radius, 1);
  assert.equal(resets, 1);
  for (const joint of joints) {
    assert.deepEqual(joint.settings, { hitRadius: 0.25, stiffness: 1, gravityPower: 0.12 });
  }
});

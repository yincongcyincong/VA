import { skipRemoteModelTests } from './fixtures/model-assets.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Vector3 } from 'three';
import { actions } from '../desktop/actions.js';
import { windowsMotionParameters } from '../desktop/windows-motion-config.js';
import { windowsMotionForModel, sampleWindowsMotion, sampleWindowsFeet } from '../desktop/windows-motion.js';
import { createWindowsFootwork } from '../desktop/windows-dance-motion.js';
import { loadVrmRig } from './fixtures/vrm-rig.mjs';

const dances = Object.keys(actions).filter(id => id.startsWith('dance'));
const boneNames = { hips: 'hips', rightLeg: 'rightUpperLeg', leftLeg: 'leftUpperLeg',
  rightKnee: 'rightLowerLeg', leftKnee: 'leftLowerLeg', rightFoot: 'rightFoot', leftFoot: 'leftFoot' };
async function fixture(id) {
  const vrm = await loadVrmRig(id), root = new Group(); root.add(vrm.scene);
  root.updateMatrixWorld(true);
  const rig = Object.fromEntries(Object.entries(boneNames).map(([key, name]) => [key, vrm.humanoid.getNormalizedBoneNode(name)]));
  const footwork = createWindowsFootwork(rig, root);
  return { vrm, root, rig, footwork };
}
function pose(f, parameters, progress) {
  const { vrm, root, rig, footwork } = f;
  vrm.humanoid.resetNormalizedPose();
  const sample = sampleWindowsMotion(parameters, progress * parameters.seconds, parameters.seconds);
  for (const [key, axes] of Object.entries(sample.rotations)) rig[key]?.rotation.set(...axes);
  const feet = parameters.feet && sampleWindowsFeet(parameters.feet, progress, sample.strength,
    parameters.feet.modelStride[vrm.meta.name] ?? 1, footwork.stance);
  root.position.set(...(feet ? [feet.shift * footwork.legLength, -feet.sink * footwork.legLength,
    feet.advance * footwork.legLength] : sample.position));
  root.rotation.y = sample.yaw;
  if (feet) footwork.apply(feet);
  vrm.update(0); root.updateMatrixWorld(true);
  return feet;
}

for (const [id, name] of [['05_GLM_V1', 'GLM'], ['03_GPT_V2', 'GPT']]) {
  test(`${name} keeps alternating real steps without locking its lower body`, { skip: skipRemoteModelTests }, async () => {
    const f = await fixture(id);
    const rest = ['right', 'left'].map(side => f.rig[side + 'Foot'].getWorldPosition(new Vector3()));
    let maximumBend = 0;
    const lifts = [0, 0], movements = [0, 0];
    for (const action of dances) for (let frame = 1; frame < 32; frame++) {
      const parameters = windowsMotionForModel(windowsMotionParameters(action), name);
      assert.equal(parameters.feet.enabled, true);
      const contacts = pose(f, parameters, frame / 32);
      assert.ok(contacts);
      for (const [index, side] of ['right', 'left'].entries()) {
        const foot = f.rig[side + 'Foot'].getWorldPosition(new Vector3());
        if (name === 'GLM') {
          const upper = f.vrm.humanoid.getRawBoneNode(side + 'UpperLeg').getWorldPosition(new Vector3());
          const knee = f.vrm.humanoid.getRawBoneNode(side + 'LowerLeg').getWorldPosition(new Vector3());
          const ankle = f.vrm.humanoid.getRawBoneNode(side + 'Foot').getWorldPosition(new Vector3());
          maximumBend = Math.max(maximumBend, 180 - upper.sub(knee).angleTo(ankle.sub(knee)) * 180 / Math.PI);
        }
        lifts[index] = Math.max(lifts[index], foot.y - rest[index].y);
        movements[index] = Math.max(movements[index], foot.distanceTo(rest[index]));
      }
    }
    assert.ok(lifts.every(height => height > f.footwork.legLength * .01), 'both feet must leave the floor');
    assert.ok(movements.every(distance => distance > f.footwork.legLength * .05), 'both legs must really step');
    if (name === 'GLM') assert.ok(maximumBend < 40.5, `GLM folds its leg by ${maximumBend.toFixed(1)} degrees`);
    const turn = windowsMotionForModel(windowsMotionParameters('dance-spin'), name);
    assert.equal(sampleWindowsMotion(turn, turn.seconds, turn.seconds).yaw, Math.PI * 2);
  });
}

test('Kimi keeps gentle knee bends while MiniMax lifts the entire rigid shoe above its resting floor', { skip: skipRemoteModelTests }, async t => {
  for (const [id, name] of [['08_Kimi_V1', 'Kimi'], ['09_MiniMax_V2', 'MiniMax']]) {
    const f = await fixture(id), shoes = [[], []], initialFloor = [Infinity, Infinity];
    const feet = ['right', 'left'].map(side => f.vrm.humanoid.getRawBoneNode(side + 'Foot'));
    f.vrm.scene.traverse(mesh => {
      if (!mesh.isSkinnedMesh) return;
      const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
      for (let i = 0; i < position.count; i++) for (let side = 0; side < 2; side++) {
        let weight = 0;
        for (let slot = 0; slot < 4; slot++) if (mesh.skeleton.bones[skinIndex.getComponent(i, slot)] === feet[side]) weight += skinWeight.getComponent(i, slot);
        if (weight < .9999) continue;
        const point = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
        if (point.y > feet[side].getWorldPosition(new Vector3()).y + f.footwork.legLength * .05) continue;
        shoes[side].push({ mesh, i }); initialFloor[side] = Math.min(initialFloor[side], point.y);
      }
    });
    assert.ok(shoes.every(vertices => vertices.length > 50));
    const maxClearance = [0, 0]; let maxBend = 0, supportBend = 0;
    for (const action of dances) for (let frame = 1; frame < 32; frame++) {
      const parameters = windowsMotionForModel(windowsMotionParameters(action), name);
      const contacts = pose(f, parameters, frame / 32);
      for (const [sideIndex, side] of ['right', 'left'].entries()) {
        const hip = f.rig[side + 'Leg'].getWorldPosition(new Vector3());
        const knee = f.rig[side + 'Knee'].getWorldPosition(new Vector3());
        const ankle = f.rig[side + 'Foot'].getWorldPosition(new Vector3());
        const bend = 180 - hip.sub(knee).angleTo(ankle.sub(knee)) * 180 / Math.PI;
        maxBend = Math.max(maxBend, bend);
        if (contacts?.[side][1] < .001) supportBend = Math.max(supportBend, bend);
        if (name === 'MiniMax') {
          const floor = Math.min(...shoes[sideIndex].map(({ mesh, i }) => mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).y));
          maxClearance[sideIndex] = Math.max(maxClearance[sideIndex], floor - initialFloor[sideIndex]);
        }
      }
    }
    if (name === 'Kimi') { assert.ok(maxBend < 35.01); assert.ok(supportBend < 25); }
    else assert.ok(maxClearance.every(height => height > f.footwork.legLength * .04), 'both complete soles must visibly leave the floor');
    t.diagnostic(`${name}: max knee ${maxBend.toFixed(1)}°, support ${supportBend.toFixed(1)}°, shoe clearance ${maxClearance.join('/')}`);
  }
});

test('Kimi completes a turn with deliberate steps rather than the previous rapid foot shuffle', () => {
  const parameters = windowsMotionForModel(windowsMotionParameters('dance-spin'), 'Kimi');
  const episodes = { right: 0, left: 0 }, raised = { right: false, left: false };
  for (let i = 0; i <= 2000; i++) {
    const feet = sampleWindowsFeet(parameters.feet, i / 2000, 1);
    for (const side of ['right', 'left']) {
      const up = feet[side][1] > .001;
      if (up && !raised[side]) episodes[side]++;
      raised[side] = up;
    }
  }
  assert.ok(episodes.right >= 4 && episodes.right <= 7);
  assert.ok(episodes.left >= 4 && episodes.left <= 7);
  assert.ok(parameters.seconds / (episodes.right + episodes.left) >= .45);
});

test('MiniMax soles contain no triangles or elastic edges connecting left and right shoes', { skip: skipRemoteModelTests }, async () => {
  const f = await fixture('09_MiniMax_V2');
  const feet = ['right', 'left'].map(side => f.vrm.humanoid.getRawBoneNode(side + 'Foot'));
  let checked = 0;
  const edges = [];
  f.vrm.scene.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    const index = mesh.geometry.index;
    const footFor = (vertex, minimum = .98) => {
      for (let slot = 0; slot < 4; slot++) if (skinWeight.getComponent(vertex, slot) > minimum) {
        return feet.indexOf(mesh.skeleton.bones[skinIndex.getComponent(vertex, slot)]);
      }
      return -1;
    };
    const ceiling = Math.max(...feet.map(foot => foot.getWorldPosition(new Vector3()).y)) + f.footwork.legLength * .1;
    const parent = new Int32Array(position.count).fill(-1);
    for (let i = 0; i < position.count; i++) {
      if (mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).y <= ceiling) parent[i] = i;
    }
    const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const unite = (a, b) => { if (parent[a] >= 0 && parent[b] >= 0) parent[find(a)] = find(b); };
    for (let i = 0; i < index.count; i += 3) {
      const ids = [index.getX(i), index.getX(i + 1), index.getX(i + 2)], sides = ids.map(footFor);
      unite(ids[0], ids[1]); unite(ids[1], ids[2]); unite(ids[2], ids[0]);
      assert.ok(!(sides.includes(0) && sides.includes(1)), 'one face still joins both soles');
      if (!ids.every(vertex => footFor(vertex, .99999) >= 0)) continue;
      checked++;
      for (let k = 0; k < 3; k++) {
        const a = ids[k], b = ids[(k + 1) % 3];
        edges.push({ mesh, a, b, length: mesh.getVertexPosition(a, new Vector3()).distanceTo(mesh.getVertexPosition(b, new Vector3())) });
      }
    }
    const components = new Map();
    for (let i = 0; i < position.count; i++) {
      if (parent[i] < 0 || footFor(i) < 0) continue;
      const key = find(i), side = footFor(i);
      if (components.has(key)) assert.equal(components.get(key), side, 'a low mesh path still connects both shoes');
      else components.set(key, side);
    }
  });
  assert.ok(checked > 500);
  const parameters = windowsMotionForModel(windowsMotionParameters('dance-knee-lift'), 'MiniMax');
  pose(f, parameters, .2);
  for (const { mesh, a, b, length } of edges) {
    const current = mesh.getVertexPosition(a, new Vector3()).distanceTo(mesh.getVertexPosition(b, new Vector3()));
    assert.ok(Math.abs(current - length) < 2e-5, 'shoe face stretched into a bridge when one foot lifted');
  }
});

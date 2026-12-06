import { skipRemoteModelTests } from './fixtures/model-assets.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Matrix4, Vector3 } from 'three';
import { loadVrmRig } from './fixtures/vrm-rig.mjs';
import { actions, danceActions } from '../desktop/actions.js';
import { createWindowsFootwork } from '../desktop/windows-dance-motion.js';
import { windowsMotionParameters } from '../desktop/windows-motion-config.js';
import { sampleWindowsMotion, sampleWindowsFeet } from '../desktop/windows-motion.js';

const shoes = [
  ['02_Claude_V3', [[.050, -.501, .014], [.103, -.420, .137]], [[-.100, -.501, .014], [-.047, -.420, .137]]],
  ['03_GPT_V2', [[.012, -.501, .056], [.059, -.442, .181]], [[-.082, -.501, .056], [-.035, -.442, .181]]],
  ['04_Gemini_V2', [[.063, -.501, .007], [.158, -.425, .141]], [[-.097, -.501, -.033], [-.004, -.425, .116]]],
  ['05_GLM_V1', [[.062, -.501, -.014], [.126, -.425, .126]], [[-.126, -.501, -.014], [-.062, -.425, .126]]],
  ['08_Kimi_V1', [[.039, -.501, -.014], [.106, -.405, .085]], [[-.075, -.501, -.016], [-.013, -.405, .087]]],
  ['09_MiniMax_V2', [[.005, -.501, -.026], [.074, -.405, .129]], [[-.074, -.501, -.026], [-.005, -.405, .129]]],
];

for (const [id, ...bounds] of shoes) test(`${id} keeps the baked shoes rigid through every Windows dance`, { skip: skipRemoteModelTests }, async t => {
  const vrm = await loadVrmRig(id), root = new Group(); root.add(vrm.scene); root.updateMatrixWorld(true);
  const meshes = [];
  vrm.scene.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const { position } = mesh.geometry.attributes;
    const vertices = [];
    for (let i = 0; i < position.count; i++) {
      const point = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
      const side = bounds.findIndex(([min, max]) => point.toArray().every((value, axis) => value >= min[axis] && value <= max[axis]));
      if (side >= 0) vertices.push({ i, point, side });
    }
    const rest = Array.from({ length: Math.ceil(position.count / 17) }, (_, i) =>
      mesh.getVertexPosition(Math.min(i * 17, position.count - 1), new Vector3()));
    meshes.push({ mesh, vertices, rest });
  });
  root.updateMatrixWorld(true);
  const rig = { hips: vrm.humanoid.getNormalizedBoneNode('hips') };
  for (const side of ['left', 'right']) for (const [part, bone] of [['Leg', 'UpperLeg'], ['Knee', 'LowerLeg'], ['Foot', 'Foot']]) {
    rig[side + part] = vrm.humanoid.getNormalizedBoneNode(side + bone);
  }
  const footwork = createWindowsFootwork(rig, root);
  const bendAngle = side => {
    const hip = rig[side + 'Leg'].getWorldPosition(new Vector3());
    const knee = rig[side + 'Knee'].getWorldPosition(new Vector3());
    const foot = rig[side + 'Foot'].getWorldPosition(new Vector3());
    return (Math.PI - hip.sub(knee).angleTo(foot.sub(knee))) * 180 / Math.PI;
  };
  if (id === '02_Claude_V3') {
    assert.ok(bendAngle('left') < 8 && bendAngle('right') < 8, 'Claude must have two straight rest legs');
  }
  const feet = ['left', 'right'].map(side => vrm.humanoid.getRawBoneNode(side + 'Foot'));
  const inverse = feet.map(foot => foot.matrixWorld.clone().invert());
  const counts = [0, 0]; for (const { vertices } of meshes) for (const vertex of vertices) counts[vertex.side]++;
  assert.ok(counts.every(count => count > 200), 'both complete shoe surfaces must be checked');
  let maxError = 0, maxSupportBend = 0;
  for (const action of ['dance', ...danceActions]) for (let frame = 1; frame < 16; frame++) {
    const profile = windowsMotionParameters(action);
    const pose = sampleWindowsMotion(profile, actions[action].seconds * frame / 16, profile.seconds, { strength: 1 });
    const targets = sampleWindowsFeet(profile.feet, pose.inputs.progress, 1, 1, footwork.stance);
    root.position.set(targets.shift * footwork.legLength, -targets.sink * footwork.legLength, targets.advance * footwork.legLength);
    root.rotation.y = pose.yaw; rig.hips.rotation.set(...(pose.rotations.hips ?? [0, 0, 0]));
    for (const side of ['left', 'right']) {
      rig[side + 'Leg'].quaternion.identity(); rig[side + 'Knee'].quaternion.identity();
    }
    footwork.apply(targets); vrm.update(0); root.updateMatrixWorld(true);
    if (id === '02_Claude_V3' && action === 'dance-side') for (const side of ['left', 'right']) {
      if (targets[side][1] < .001) maxSupportBend = Math.max(maxSupportBend, bendAngle(side));
    }
    const deltas = feet.map((foot, side) => new Matrix4().multiplyMatrices(foot.matrixWorld, inverse[side]));
    for (const { mesh, vertices } of meshes) for (const { i, point, side } of vertices) {
      const expected = point.clone().applyMatrix4(deltas[side]);
      const actual = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
      const error = actual.distanceTo(expected); maxError = Math.max(maxError, error);
      assert.ok(error < 1e-5, `${action}: shoe vertex ${i} stretched by ${error}`);
    }
  }
  if (id === '02_Claude_V3') {
    t.diagnostic(`Claude maximum support-leg bend: ${maxSupportBend.toFixed(1)} degrees`);
    assert.ok(maxSupportBend < 45, 'Claude support leg must not collapse into a deep crouch');
  }
  root.position.set(0, 0, 0); root.quaternion.identity();
  vrm.humanoid.resetNormalizedPose(); vrm.update(0); root.updateMatrixWorld(true);
  for (const { mesh, rest } of meshes) for (let i = 0; i < rest.length; i++) {
    const vertex = Math.min(i * 17, mesh.geometry.attributes.position.count - 1);
    assert.ok(mesh.getVertexPosition(vertex, new Vector3()).distanceTo(rest[i]) < 1e-5, 'returning to idle changed the bind shape');
  }
  t.diagnostic(`${counts.join('/')} shoe vertices; maximum deformation ${maxError.toExponential(2)}`);
});

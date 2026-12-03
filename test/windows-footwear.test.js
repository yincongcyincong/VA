import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bone, BufferGeometry, Float32BufferAttribute, Group, Matrix4, MeshBasicMaterial,
  Quaternion, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three';
import { stabilizeWindowsFootwear } from '../desktop/windows-footwear.js';
import { loadWindowsVrmRig } from './fixtures/vrm-rig.mjs';
import { actions, danceActions } from '../desktop/actions.js';
import { createWindowsFootwork, windowsDanceMotion as sampleDance } from '../desktop/windows-dance-motion.js';
import { windowsMotionParameters } from '../desktop/windows-motion-config.js';
const windowsDanceMotion = (action, time, strength, stride, stance) =>
  sampleDance(action, time, strength, stride, stance, windowsMotionParameters(action));

function fixture(name = 'GPT') {
  const scene = new Group(), calf = new Bone(), foot = new Bone(), toes = new Bone(), hips = new Bone();
  scene.add(hips); hips.add(calf); calf.add(foot); foot.add(toes);
  calf.position.y = 1; foot.position.y = -1; toes.position.z = .25;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([
    0, -.1, .1, .1, -.1, .1, 0, .1, 0, 0, .27, 0, 0, 1.2, 0, .7, 0, 0,
  ], 3));
  geometry.setIndex([0, 1, 2]);
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute([
    0, 1, 2, 0, 0, 1, 2, 0, 0, 1, 2, 0, 0, 1, 2, 0, 0, 1, 2, 0, 0, 1, 3, 0,
  ], 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute([
    .3, .4, .3, 0, .4, .5, .1, 0, .5, .5, 0, 0, .5, .5, 0, 0, .8, .2, 0, 0, .2, .3, .5, 0,
  ], 4));
  const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial()); scene.add(mesh);
  scene.updateMatrixWorld(true); mesh.bind(new Skeleton([calf, foot, toes, hips]));
  const bones = { leftLowerLeg: calf, leftFoot: foot, leftToes: toes };
  return { scene, mesh, calf, foot, vrm: { scene, meta: { name }, humanoid: { getRawBoneNode: name => bones[name] } } };
}

test('Windows shoe soles stay rigid during calf motion, with a soft cuff and untouched skirt weights', () => {
  const { vrm, scene, mesh, calf, foot } = fixture();
  const original = mesh.geometry.attributes.skinWeight.clone();
  const before = Array.from({ length: 6 }, (_, i) => mesh.getVertexPosition(i, new Vector3()));
  stabilizeWindowsFootwear(vrm);
  const { skinWeight, skinIndex } = mesh.geometry.attributes;
  for (const i of [0, 1, 2]) {
    assert.equal(skinIndex.getX(i), 1); assert.equal(skinWeight.getX(i), 1);
    assert.ok(mesh.getVertexPosition(i, new Vector3()).distanceTo(before[i]) < 1e-7, 'bind pose must not change');
  }
  assert.ok(skinWeight.getX(3) > 0 && skinWeight.getX(3) < 1, 'cuff must blend');
  for (const i of [4, 5]) for (let slot = 0; slot < 4; slot++) {
    assert.equal(skinWeight.getComponent(i, slot), original.getComponent(i, slot));
  }
  for (const yaw of [-2.5, -.8, 1.7]) {
    calf.rotation.set(.8, yaw, .3);
    foot.quaternion.copy(foot.parent.getWorldQuaternion(new Quaternion()).invert());
    scene.updateMatrixWorld(true);
    const a = mesh.getVertexPosition(0, new Vector3()), b = mesh.getVertexPosition(1, new Vector3());
    assert.ok(Math.abs(a.distanceTo(b) - before[0].distanceTo(before[1])) < 1e-7);
  }
});

test('custom VRMs keep their authored weights', () => {
  const { vrm, mesh } = fixture('Custom avatar');
  const original = mesh.geometry.attributes.skinWeight;
  stabilizeWindowsFootwear(vrm);
  assert.equal(mesh.geometry.attributes.skinWeight, original);
});

// Bounds are measured on the source shoe surfaces, independently of repaired
// weights. They include heels, flowers and other vertices wrongly on the hips.
const shoes = [
  ['02_Claude_V3', [[.050, -.501, .014], [.103, -.420, .137]], [[-.100, -.501, .014], [-.047, -.420, .137]]],
  ['03_GPT_V2', [[.012, -.501, .056], [.059, -.442, .181]], [[-.082, -.501, .056], [-.035, -.442, .181]]],
  ['04_Gemini_V2', [[.063, -.501, .007], [.158, -.425, .141]], [[-.097, -.501, -.033], [-.004, -.425, .116]]],
  ['05_GLM_V1', [[.062, -.501, -.014], [.126, -.425, .126]], [[-.126, -.501, -.014], [-.062, -.425, .126]]],
  ['08_Kimi_V1', [[.039, -.501, -.014], [.106, -.405, .085]], [[-.075, -.501, -.016], [-.013, -.405, .087]]],
  ['09_MiniMax_V2', [[.005, -.501, -.026], [.074, -.405, .129]], [[-.074, -.501, -.026], [-.005, -.405, .129]]],
];

for (const [id, ...bounds] of shoes) test(`${id} preserves the complete shoes through every Windows dance and leaves the rest mesh intact`, async t => {
  const vrm = await loadWindowsVrmRig(id), root = new Group(); root.add(vrm.scene); root.updateMatrixWorld(true);
  const meshes = [];
  vrm.scene.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    const vertices = [];
    for (let i = 0; i < position.count; i++) {
      const point = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
      const side = bounds.findIndex(([min, max]) => point.toArray().every((value, axis) => value >= min[axis] && value <= max[axis]));
      if (side >= 0) vertices.push({ i, point, side });
    }
    const rest = Array.from({ length: Math.ceil(position.count / 17) }, (_, i) =>
      mesh.getVertexPosition(Math.min(i * 17, position.count - 1), new Vector3()));
    meshes.push({ mesh, vertices, rest, skinIndex, skinWeight });
  });
  stabilizeWindowsFootwear(vrm);
  root.updateMatrixWorld(true);
  let pelvisVertices = 0;
  for (const { mesh, rest, skinIndex, skinWeight } of meshes) {
    for (let i = 0; i < rest.length; i++) {
      const vertex = Math.min(i * 17, mesh.geometry.attributes.position.count - 1);
      assert.ok(mesh.getVertexPosition(vertex, new Vector3()).distanceTo(rest[i]) < 1e-5, 'rest mesh changed');
      const point = rest[i].clone().applyMatrix4(mesh.matrixWorld);
      if (Math.abs(point.x) < .18 || point.y > -.1) continue;
      for (let slot = 0; slot < 4; slot++) {
        const bone = mesh.skeleton.bones[skinIndex.getComponent(vertex, slot)];
        if (bone !== vrm.humanoid.getRawBoneNode('hips') || skinWeight.getComponent(vertex, slot) < .9) continue;
        for (let j = 0; j < 4; j++) {
          assert.equal(mesh.geometry.attributes.skinIndex.getComponent(vertex, j), skinIndex.getComponent(vertex, j), 'dress hem reattached');
          assert.equal(mesh.geometry.attributes.skinWeight.getComponent(vertex, j), skinWeight.getComponent(vertex, j), 'dress hem weights changed');
        }
        pelvisVertices++;
      }
    }
  }
  if (id !== '09_MiniMax_V2') assert.ok(pelvisVertices > 10, 'dress hem coverage');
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
    const pose = windowsDanceMotion(action, actions[action].seconds * frame / 16, 1, 1, footwork.stance);
    root.position.set(pose.feet.shift * footwork.legLength, -pose.feet.sink * footwork.legLength, pose.feet.advance * footwork.legLength);
    root.rotation.y = pose.yaw; rig.hips.rotation.set(...(pose.offsets?.hips ?? [0, 0, 0]));
    for (const side of ['left', 'right']) {
      rig[side + 'Leg'].quaternion.identity(); rig[side + 'Knee'].quaternion.identity();
    }
    footwork.apply(pose.feet); vrm.update(0); root.updateMatrixWorld(true);
    if (id === '02_Claude_V3' && action === 'dance-side') for (const side of ['left', 'right']) {
      if (pose.feet[side][1] < .001) maxSupportBend = Math.max(maxSupportBend, bendAngle(side));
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

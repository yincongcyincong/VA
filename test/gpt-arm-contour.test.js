import { skipRemoteModelTests } from './fixtures/model-assets.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Line3, Vector3 } from 'three';
import { loadVrmRig } from './fixtures/vrm-rig.mjs';

test('GPT exposed forearm skin keeps an even contour through arm poses and returns to rest', { skip: skipRemoteModelTests }, async () => {
  const vrm = await loadVrmRig('03_GPT_V2'), root = new Group();
  root.add(vrm.scene); root.updateMatrixWorld(true);
  let mesh;
  vrm.scene.traverse(node => { if (node.isSkinnedMesh && node.geometry.attributes.position.count === 64111) mesh = node; });
  assert.ok(mesh, 'the original body mesh topology must be retained');
  // Skin landmarks at the sleeve opening, including the previous triangular bulge.
  const landmarks = { left: [45717, 45735, 45752, 48971, 49397, 49399, 49412], right: [17062, 10106, 10050] };
  const rest = Object.values(landmarks).flat().map(i => [i, mesh.getVertexPosition(i, new Vector3()).clone()]);
  const poses = [
    [0, 0, 0],
    [.92, .03, 0],
    [.6, .2, .9],
    [-.3, -.3, 1.2],
  ];
  for (const [opening, roll, bend] of poses) {
    vrm.humanoid.resetNormalizedPose();
    vrm.humanoid.getNormalizedBoneNode('chest').rotation.y = .2;
    for (const [side, sign] of [['left', 1], ['right', -1]]) {
      vrm.humanoid.getNormalizedBoneNode(side + 'UpperArm').rotation.set(-.2, 0, -sign * opening);
      vrm.humanoid.getNormalizedBoneNode(side + 'LowerArm').rotation.set(sign * roll, 0, sign * bend);
    }
    vrm.update(0); root.updateMatrixWorld(true);
    for (const side of ['left', 'right']) {
      const bones = ['UpperArm', 'LowerArm', 'Hand'].map(part => vrm.humanoid.getRawBoneNode(side + part));
      const points = bones.map(bone => bone.getWorldPosition(new Vector3()));
      const segments = [new Line3(points[0], points[1]), new Line3(points[1], points[2])];
      for (const i of landmarks[side]) {
        const point = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
        const radius = Math.min(...segments.map(segment => point.distanceTo(segment.closestPointToPoint(point, true, new Vector3()))));
        assert.ok(radius < .043, `${side} forearm skin ${i} bulges ${radius.toFixed(4)} away from its arm`);
      }
    }
  }
  vrm.humanoid.resetNormalizedPose(); vrm.update(0); root.updateMatrixWorld(true);
  for (const [i, point] of rest) assert.ok(mesh.getVertexPosition(i, new Vector3()).distanceTo(point) < 1e-6);
});

import { skipRemoteModelTests } from './fixtures/model-assets.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Matrix4, Vector3 } from 'three';
import { actions } from '../desktop/actions.js';
import { windowsMotionParameters } from '../desktop/windows-motion-config.js';
import { sampleWindowsFeet, sampleWindowsMotion, windowsMotionForModel } from '../desktop/windows-motion.js';
import { createWindowsFootwork } from '../desktop/windows-dance-motion.js';
import { createFootwork } from '../desktop/footwork.js';
import { groundedDanceMotion } from '../desktop/grounded-dance-motion.js';
import { loadVrmRig } from './fixtures/vrm-rig.mjs';

for (const [id, name, band, depth, centers] of [
  ['03_GPT_V2', 'GPT', [-.385, -.31], [.06, .12], [-.062, .039]],
  ['05_GLM_V1', 'GLM', [-.365, -.31], [-.025, .085], [-.090, .086]],
]) for (const platform of ['win32', 'darwin']) {
  test(`${name} shared VRM keeps straight rest legs and stable calves through ${platform} dances`, { skip: skipRemoteModelTests }, async () => {
    const vrm = await loadVrmRig(id), root = new Group();
    root.add(vrm.scene); root.updateMatrixWorld(true);
    const rig = { hips: vrm.humanoid.getNormalizedBoneNode('hips') };
    for (const side of ['right', 'left']) {
      for (const [part, bone] of [['Leg', 'UpperLeg'], ['Knee', 'LowerLeg'], ['Foot', 'Foot']]) {
        rig[side + part] = vrm.humanoid.getNormalizedBoneNode(side + bone);
      }
      const upper = rig[side + 'Leg'].getWorldPosition(new Vector3());
      const knee = rig[side + 'Knee'].getWorldPosition(new Vector3());
      const foot = rig[side + 'Foot'].getWorldPosition(new Vector3());
      const bend = 180 - upper.clone().sub(knee).angleTo(foot.clone().sub(knee)) * 180 / Math.PI;
      assert.ok(bend < 2, `${side} knee is already bent ${bend.toFixed(1)} degrees at rest`);
      if (name === 'GPT') {
        const toes = vrm.humanoid.getRawBoneNode(side + 'Toes').getWorldPosition(new Vector3());
        assert.ok(foot.z > .05 && toes.z > foot.z, 'ankle and toes must sit inside the forward-facing shoe');
      }
    }
    const footwork = (platform === 'win32' ? createWindowsFootwork : createFootwork)(rig, root);
    const shins = ['right', 'left'].map(side => vrm.humanoid.getRawBoneNode(side + 'LowerLeg'));
    const inverses = shins.map(bone => bone.matrixWorld.clone().invert());
    const vertices = [], rest = [];
    vrm.scene.traverse(mesh => {
      if (!mesh.isSkinnedMesh) return;
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        const point = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
        if (i % 37 === 0) rest.push({ mesh, i, point });
        // Examine the visible calf surface above the boot rim, on both sides.
        if (point.y <= band[0] || point.y >= band[1] || point.z <= depth[0] || point.z >= depth[1]) continue;
        const side = point.x < 0 ? 0 : 1;
        if (Math.abs(point.x - centers[side]) < .02) vertices.push({ mesh, i, side, point });
      }
    });
    assert.ok(vertices.filter(v => v.side === 0).length > 10);
    assert.ok(vertices.filter(v => v.side === 1).length > 10);
    for (const action of Object.keys(actions).filter(id => id.startsWith('dance'))) {
      const parameters = windowsMotionForModel(windowsMotionParameters(action), name);
      for (let frame = 1; frame < 17; frame++) {
        vrm.humanoid.resetNormalizedPose();
        const progress = frame / 18;
        let feet, yaw;
        if (platform === 'win32') {
          const sample = sampleWindowsMotion(parameters, progress * parameters.seconds, parameters.seconds);
          for (const [key, values] of Object.entries(sample.rotations)) rig[key]?.rotation.set(...values);
          feet = sampleWindowsFeet(parameters.feet, progress, sample.strength, 1, footwork.stance);
          yaw = sample.yaw;
        } else {
          const sample = groundedDanceMotion(action, progress * actions[action].seconds, 1, 1, footwork.stance);
          rig.hips.rotation.set(...(sample.offsets?.hips ?? [0, 0, 0]));
          feet = sample.feet; yaw = sample.yaw;
        }
        root.position.set(feet.shift * footwork.legLength, -feet.sink * footwork.legLength, feet.advance * footwork.legLength);
        root.rotation.y = yaw;
        footwork.apply(feet); vrm.update(0); root.updateMatrixWorld(true);
        const deltas = shins.map((bone, side) => new Matrix4().multiplyMatrices(bone.matrixWorld, inverses[side]));
        for (const { mesh, i, side, point } of vertices) {
          const expected = point.clone().applyMatrix4(deltas[side]);
          const actual = mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld);
          assert.ok(actual.distanceTo(expected) < 1e-5, `${action}: calf vertex ${i} is pulled away from its shin`);
        }
      }
    }
    root.position.set(0, 0, 0); root.quaternion.identity();
    vrm.humanoid.resetNormalizedPose(); vrm.update(0); root.updateMatrixWorld(true);
    for (const { mesh, i, point } of rest) {
      assert.ok(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).distanceTo(point) < 1e-5,
        'returning to idle must restore the original shape');
    }
  });
}

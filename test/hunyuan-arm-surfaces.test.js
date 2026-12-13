import { modelAssets, skipRemoteModelTests } from './fixtures/model-assets.mjs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin } from '@pixiv/three-vrm';
import { Quaternion, Vector3 } from 'three';

globalThis.ProgressEvent ??= class extends Event {
  constructor(type, properties) { super(type); Object.assign(this, properties); }
};

async function loadRepairedBody(outfit = 'Swimwear') {
  const bytes = await readFile(join(modelAssets, `assets/optional-models/deepseek-hunyuan-v3/DeepSeek-${outfit}-Hunyuan-V3.vrm`));
  const length = bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + length));
  if (outfit === 'Swimwear') assert.equal(gltf.extras.vaArmSurfaceRepair.version, 1);
  gltf.buffers[0].uri = 'data:application/octet-stream;base64,' + bytes.subarray(28 + length).toString('base64');
  gltf.materials = gltf.materials.map(material => ({ name: material.name }));
  gltf.images = []; gltf.textures = [];
  delete gltf.extensions.VRMC_vrm.meta.thumbnailImage;
  const asset = await new GLTFLoader().register(parser => new VRMLoaderPlugin(parser)).parseAsync(JSON.stringify(gltf), '');
  const vrm = asset.userData.vrm;
  const meshes = [];
  vrm.scene.traverse(node => { if (node.isSkinnedMesh && node.name.includes('DeepSeek')) meshes.push(node); });
  const update = () => {
    vrm.update(0);
    vrm.scene.updateMatrixWorld(true);
    for (const mesh of meshes) mesh.skeleton.update();
  };
  update();
  return { vrm, meshes, update, contourVersion: gltf.extras?.vaArmContour?.version };
}

const worldVertex = (mesh, index) => mesh.getVertexPosition(index, new Vector3()).applyMatrix4(mesh.matrixWorld);

test('Hunyuan elbow surfaces retain useful thickness at 90 and 120 degrees', { skip: skipRemoteModelTests }, async () => {
  const { vrm, meshes, update } = await loadRepairedBody();
  for (const [side, sign] of [['left', 1], ['right', -1]]) {
    const shoulder = vrm.humanoid.getRawBoneNode(side + 'UpperArm');
    const elbow = vrm.humanoid.getRawBoneNode(side + 'LowerArm');
    const wrist = vrm.humanoid.getRawBoneNode(side + 'Hand');
    const center = elbow.getWorldPosition(new Vector3());
    const along = center.clone().sub(shoulder.getWorldPosition(new Vector3())).normalize();
    const samples = [];
    for (const mesh of meshes) {
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        const delta = worldVertex(mesh, i).sub(center);
        if (Math.abs(delta.dot(along)) < .004 && delta.length() < .05) samples.push([mesh, i]);
      }
    }
    assert.ok(samples.length > 100, side + ' elbow section is missing');
    for (const [degrees, minimum] of [[90, .032], [120, .023]]) {
      vrm.humanoid.getNormalizedBoneNode(side + 'LowerArm').rotation.z = sign * degrees * Math.PI / 180;
      update();
      const pivot = elbow.getWorldPosition(new Vector3());
      const upper = pivot.clone().sub(shoulder.getWorldPosition(new Vector3())).normalize();
      const lower = wrist.getWorldPosition(new Vector3()).sub(pivot).normalize();
      const radial = new Vector3().crossVectors(new Vector3(0, 0, 1), upper.add(lower).normalize()).normalize();
      const values = samples.map(([mesh, index]) => worldVertex(mesh, index).sub(pivot).dot(radial)).sort((a, b) => a - b);
      const thickness = values[Math.floor((values.length - 1) * .95)] - values[Math.floor((values.length - 1) * .05)];
      assert.ok(thickness > minimum, `${side} elbow collapsed to ${thickness} at ${degrees} degrees`);
    }
    vrm.humanoid.getNormalizedBoneNode(side + 'LowerArm').rotation.set(0, 0, 0);
    update();
  }
});

test('Hunyuan shoulder joins stay closed when both arms are raised and bent', { skip: skipRemoteModelTests }, async () => {
  const { vrm, meshes, update } = await loadRepairedBody();
  const points = new Map(), pairs = [];
  for (const mesh of meshes) {
    const position = mesh.geometry.attributes.position;
    for (let i = 0; i < position.count; i++) {
      if (Math.abs(Math.abs(position.getX(i)) - .089) > 1e-6 || position.getY(i) < .65) continue;
      const key = [position.getX(i), position.getY(i), position.getZ(i)].map(value => value.toFixed(6)).join(',');
      const original = points.get(key);
      if (original && original[0] !== mesh) pairs.push([original, [mesh, i]]);
      else points.set(key, [mesh, i]);
    }
  }
  assert.ok(pairs.length > 100, 'The connected shoulder boundaries are missing');
  for (const [side, sign] of [['left', 1], ['right', -1]]) {
    vrm.humanoid.getNormalizedBoneNode(side + 'UpperArm').rotation.z = sign * 1.3;
    vrm.humanoid.getNormalizedBoneNode(side + 'LowerArm').rotation.z = sign * 1.6;
  }
  update();
  for (const [[left, a], [right, b]] of pairs) {
    assert.ok(worldVertex(left, a).distanceTo(worldVertex(right, b)) < 1e-6, 'A shoulder seam opened under motion');
  }
});

test('Hunyuan torso and arms form a closed surface with consistently oriented faces', { skip: skipRemoteModelTests }, async () => {
  const { meshes } = await loadRepairedBody();
  const points = new Map(), edges = new Map();
  for (const mesh of meshes) {
    const position = mesh.geometry.attributes.position;
    const ids = Array.from({ length: position.count }, (_, i) => {
      const key = [position.getX(i), position.getY(i), position.getZ(i)].map(value => value.toFixed(6)).join(',');
      if (!points.has(key)) points.set(key, points.size);
      return points.get(key);
    });
    const index = mesh.geometry.index;
    for (let i = 0; i < index.count; i += 3) {
      const triangle = [ids[index.getX(i)], ids[index.getX(i + 1)], ids[index.getX(i + 2)]];
      assert.equal(new Set(triangle).size, 3, 'A degenerate face remains in the body');
      for (let j = 0; j < 3; j++) {
        const a = triangle[j], b = triangle[(j + 1) % 3];
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        const edge = edges.get(key) ?? { count: 0, direction: 0 };
        edge.count++;
        edge.direction += a < b ? 1 : -1;
        edges.set(key, edge);
      }
    }
  }
  assert.ok(edges.size > 100_000, 'The torso and arm surface was not loaded');
  const open = [...edges.values()].filter(edge => edge.count !== 2).length;
  const reversed = [...edges.values()].filter(edge => edge.direction !== 0).length;
  assert.equal(open, 0, `${open} open or nonmanifold edges remain`);
  assert.equal(reversed, 0, `${reversed} edges have inconsistent face directions`);
});


test('both DeepSeek VRMs retain a full wrist section when reaching or rolling the hand', { skip: skipRemoteModelTests }, async () => {
  for (const outfit of ['Swimwear', 'Pearl-Lace']) {
    const { vrm, meshes, update, contourVersion } = await loadRepairedBody(outfit);
    for (const [side, sign] of [['left', 1], ['right', -1]]) {
      const shoulder = vrm.humanoid.getRawBoneNode(side + 'UpperArm');
      const elbow = vrm.humanoid.getRawBoneNode(side + 'LowerArm');
      const wrist = vrm.humanoid.getRawBoneNode(side + 'Hand');
      const upperPose = vrm.humanoid.getNormalizedBoneNode(side + 'UpperArm');
      const elbowPose = vrm.humanoid.getNormalizedBoneNode(side + 'LowerArm');
      const wristPose = vrm.humanoid.getNormalizedBoneNode(side + 'Hand');
      const center = wrist.getWorldPosition(new Vector3());
      const forearm = center.clone().sub(elbow.getWorldPosition(new Vector3()));
      const span = forearm.length();
      const armLength = span + elbow.getWorldPosition(new Vector3()).distanceTo(shoulder.getWorldPosition(new Vector3()));
      const along = forearm.normalize();
      const across = new Vector3(0, 0, 1).cross(along).normalize();
      const depth = along.clone().cross(across);
      const restOrientation = wrist.getWorldQuaternion(new Quaternion()).invert();
      const samples = [];
      for (const mesh of meshes) {
        for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
          const delta = worldVertex(mesh, i).sub(center);
          if (Math.abs(delta.dot(along)) < span * .055 && delta.length() < span * .4) samples.push([mesh, i]);
        }
      }
      assert.ok(samples.length > 40, outfit + ' ' + side + ' wrist section is missing');

      const poses = [[0, 0, 0], [1.40, .42, 0], [1.15, .88, .55]];
      const restDiameters = new Map();
      if (contourVersion === 2) {
        // The wave reaches around 114 degrees of local hand roll.
        poses.push([1.50, 1.40, 2]);
        assert.ok(span / armLength > .46 && span / armLength < .5, `${outfit} ${side} forearm proportion`);
      }
      for (const [upper, lower, roll] of poses) {
        upperPose.rotation.z = sign * upper;
        elbowPose.rotation.z = sign * lower;
        wristPose.rotation.x = sign * roll;
        update();
        const pivot = wrist.getWorldPosition(new Vector3());
        const rotation = wrist.getWorldQuaternion(new Quaternion()).multiply(restOrientation);
        const points = samples.map(([mesh, index]) => worldVertex(mesh, index).sub(pivot));
        for (const axis of [across, depth]) {
          const posedAxis = axis.clone().applyQuaternion(rotation);
          const values = points.map(point => posedAxis.dot(point)).sort((a, b) => a - b);
          const diameter = values[Math.floor((values.length - 1) * .95)] - values[Math.floor((values.length - 1) * .05)];
          if (contourVersion === 2) {
            // The new bind pose has a longer forearm and an elliptical wrist.
            // Check both axes against the full arm and against their own rest sizes.
            if (!restDiameters.has(axis)) restDiameters.set(axis, diameter);
            const ratio = diameter / armLength;
            const retained = diameter / restDiameters.get(axis);
            assert.ok(ratio > .088 && ratio < .125, `${outfit} ${side} wrist/arm ratio ${ratio}`);
            assert.ok(Math.abs(retained - 1) < .08, `${outfit} ${side} wrist retained ${retained} at roll ${roll}`);
            continue;
          }
          assert.ok(diameter / span > (roll ? .27 : .29),
            `${outfit} ${side} wrist is too narrow at reach ${upper} and roll ${roll}: ${diameter / span}`);
        }
      }
      for (const joint of [upperPose, elbowPose, wristPose]) joint.rotation.set(0, 0, 0);
      update();
    }
  }
});

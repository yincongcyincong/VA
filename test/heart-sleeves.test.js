import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import { createAnimationTimeline } from '../desktop/animation-timeline.js';
import { stabilizeGarmentWeights } from '../desktop/garment-motion.js';
import { armBindDrop } from '../desktop/hand-gestures.js';
import { actionSupported, compilePerformance, resolvePerformanceAction } from '../desktop/performance-config.js';
import { createRelaxedArms } from '../desktop/relaxed-arms.js';
import { createWindowsRelaxedArms } from '../desktop/windows-relaxed-arms.js';
import { windowsMotionParameters } from '../desktop/windows-motion-config.js';
import { loadBundledVrmRig } from './fixtures/mac-vrm-rig.mjs';
import { loadWindowsVrmRig } from './fixtures/vrm-rig.mjs';

const sides = ['right', 'left'];
const { actions } = compilePerformance({});

function sleeveEdges(vrm, mesh, checkDrape) {
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const index = mesh.geometry.index;
  if (!index || !skinIndex || !skinWeight) return [];
  const raw = name => vrm.humanoid.getRawBoneNode(name);
  const cuffs = sides.map(side => {
    const wrist = raw(side + 'Hand');
    const elbow = raw(side + 'LowerArm');
    const center = wrist.getWorldPosition(new Vector3());
    return {
      hand: mesh.skeleton.bones.indexOf(wrist),
      arm: mesh.skeleton.bones.indexOf(elbow),
      center,
      radius: center.distanceTo(elbow.getWorldPosition(new Vector3())) * .9,
    };
  }).filter(({ hand, arm }) => hand >= 0 && arm >= 0);
  if (!cuffs.length) return [];
  const armJoints = sides.flatMap(side => ['UpperArm', 'LowerArm', 'Hand']
    .map(part => mesh.skeleton.bones.indexOf(raw(side + part)))).filter(joint => joint >= 0);
  const weight = (vertex, joint) => {
    let value = 0;
    for (let slot = 0; slot < 4; slot++) {
      if (skinIndex.getComponent(vertex, slot) === joint) value += skinWeight.getComponent(vertex, slot);
    }
    return value;
  };
  const edges = [];
  const seen = new Set();
  const a = new Vector3(), b = new Vector3(), center = new Vector3();
  const armWeight = vertex => armJoints.reduce((sum, joint) => sum + weight(vertex, joint), 0);
  for (let i = 0; i < index.count; i++) {
    const start = index.getX(i), end = index.getX(i % 3 === 2 ? i - 2 : i + 1);
    const key = Math.min(start, end) * position.count + Math.max(start, end);
    if (seen.has(key)) continue;
    seen.add(key);
    a.fromBufferAttribute(position, start);
    b.fromBufferAttribute(position, end);
    mesh.localToWorld(center.copy(a).lerp(b, .5));
    const cuff = cuffs.some(cuff => center.distanceTo(cuff.center) < cuff.radius &&
      weight(start, cuff.hand) + weight(end, cuff.hand) > .2 &&
      weight(start, cuff.arm) + weight(end, cuff.arm) > .2);
    const bindLength = a.distanceTo(b);
    // A long panel can span the cuff and hips in a single triangle.
    const drape = checkDrape && bindLength > .06 && Math.max(armWeight(start), armWeight(end)) > .06;
    if (cuff || drape) edges.push({ start, end, bindLength, cuff, drape });
  }
  return edges;
}

for (const [platform, load, relaxArms] of [
  ['macOS', loadBundledVrmRig, createRelaxedArms],
  ['Windows', loadWindowsVrmRig, createWindowsRelaxedArms],
]) {
  for (const id of ['04_Gemini_V2', '06_Grok_V1', '07_Qwen_V1', '08_Kimi_V1', '09_MiniMax_V2']) {
    test(`${id} keeps the sleeves from overstretching throughout the ${platform} heart pose`, async () => {
      const vrm = await load(id);
      const { scene, humanoid } = vrm;
      stabilizeGarmentWeights(vrm);
      const bone = name => humanoid.getNormalizedBoneNode(name);
      const rig = {};
      for (const side of sides) {
        rig[side + 'Arm'] = bone(side + 'UpperArm');
        rig[side + 'Elbow'] = bone(side + 'LowerArm');
        rig[side + 'Wrist'] = bone(side + 'Hand');
      }
      const media = { modelKey: 'builtin:' + vrm.meta.name, motions: ['pose-heart'], bones: Object.keys(rig) };
      const { timeline, armBase } = resolvePerformanceAction(actions['pose-heart'], media);
      assert.ok(actionSupported(actions['pose-heart'], media));
      assert.equal(armBase, 'idle');
      const animation = createAnimationTimeline(timeline, new Map(Object.entries(rig)));
      const relax = relaxArms(rig, scene);
      rig.rightArm.rotation.set(-.25, 0, 1.37 - armBindDrop(rig.rightArm, rig.rightElbow));
      rig.leftArm.rotation.set(-.26, 0, -1.37 + armBindDrop(rig.leftArm, rig.leftElbow));
      rig.rightElbow.rotation.set(.03, .16, 0);
      rig.leftElbow.rotation.set(0, -.13, 0);
      const head = bone('head');
      const torso = bone('spine');
      const chest = bone('chest');
      head.rotation.x = .06;
      relax('idle', false, platform === 'Windows' ? windowsMotionParameters('idle').relaxedArms : undefined);
      const idle = new Map(Object.values(rig).map(joint => [joint, joint.quaternion.clone()]));
      const meshes = [];
      const checkDrape = ['Qwen', 'Kimi', 'MiniMax'].includes(vrm.meta.name);
      scene.traverse(mesh => {
        if (!mesh.isSkinnedMesh) return;
        const edges = sleeveEdges(vrm, mesh, checkDrape);
        if (edges.length) meshes.push({ mesh, edges });
      });
      assert.ok(meshes.length);
      if (checkDrape) assert.ok(meshes.some(({ edges }) => edges.some(edge => edge.drape)));
      const a = new Vector3(), b = new Vector3();
      const length = (mesh, edge) => mesh.getVertexPosition(edge.start, a).distanceTo(mesh.getVertexPosition(edge.end, b));
      vrm.update(0);
      scene.updateMatrixWorld(true);
      for (const { mesh, edges } of meshes) {
        for (const edge of edges) edge.restLength = Math.max(edge.bindLength, length(mesh, edge));
      }
      for (let i = 0; i <= 40; i++) {
        const strength = i / 40;
        for (const [joint, rotation] of idle) joint.quaternion.copy(rotation);
        const breath = .017 * Math.sin(strength * Math.PI * 2);
        torso.rotation.x = breath;
        chest.rotation.x = -.6 * breath;
        head.rotation.set(.06, 1.6 * breath, .14 * strength);
        animation.apply(.5, strength, () => {});
        vrm.update(0);
        scene.updateMatrixWorld(true);
        for (const { mesh, edges } of meshes) {
          for (const edge of edges) {
            const posedLength = length(mesh, edge);
            const cuffStretch = edge.cuff && posedLength > .012 && posedLength > edge.restLength * 1.8;
            const drapeStretch = edge.drape && posedLength - edge.restLength > .036;
            if (cuffStretch || drapeStretch) {
              assert.fail(`Sleeve edge ${edge.start}–${edge.end} stretched from ${edge.restLength.toFixed(5)} to ${posedLength.toFixed(5)} at ${strength}`);
            }
          }
        }
      }
      const right = rig.rightWrist.getWorldPosition(a);
      const left = rig.leftWrist.getWorldPosition(b);
      const upperChest = bone('upperChest').getWorldPosition(new Vector3());
      assert.ok(left.x > right.x && left.distanceTo(right) < .125, 'hands meet near the center');
      if (checkDrape) assert.ok(Math.abs(left.y - right.y) < .02, 'hands meet at a similar height');
      assert.ok(right.z > upperChest.z + .04 && left.z > upperChest.z + .04, 'hands are in front of the chest');
    });
  }
}

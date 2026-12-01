import { Line3, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';

const robeModels = new Set(['Claude', 'GPT', 'Gemini 娘', 'GLM', 'Grok', 'Qwen', 'Kimi', 'MiniMax']);
const sides = ['left', 'right'];
const axes = ['getX', 'getY', 'getZ', 'getW'];
const thighNames = sides.flatMap(side => [side + 'UpperLeg', side + 'LowerLeg']);

// These fitted skirts have no separate bones to move the hem out of an advancing thigh's way.
const skirtFootwork = new Map([
  ['MiniMax', { 'dance-knee-lift': .44, 'dance-front-back': .63, 'dance-side': .65, 'dance-step-touch': .65 }],
  ['豆包', { 'dance-knee-lift': .32 }],
]);

export function garmentFootworkScale(vrm, action) {
  const limits = skirtFootwork.get(vrm?.meta.name);
  return limits && Object.hasOwn(limits, action) ? limits[action] : 1;
}

function capsuleDistance(line, point, nearest) {
  return line.closestPointToPoint(point, true, nearest).distanceTo(point);
}

export function stabilizeGarmentWeights(vrm) {
  const cover = vrm.meta.name === 'VA 封面角色';
  const robe = robeModels.has(vrm.meta.name);
  const fittedSkirt = vrm.meta.name === 'MiniMax';
  if (!cover && !robe) return;
  const { scene, humanoid } = vrm;
  scene.updateMatrixWorld(true);
  const raw = name => humanoid.getRawBoneNode(name);
  const bonePoint = name => raw(name)?.getWorldPosition(new Vector3());
  const hips = raw('hips');
  const thighs = sides.flatMap(side => {
    const start = bonePoint(side + 'UpperLeg');
    const end = bonePoint(side + 'LowerLeg');
    return start && end ? [new Line3(start, end)] : [];
  });
  const thighHeight = thighs.length === 2 ? (thighs[0].start.y + thighs[1].start.y) * .5 : 0;
  const kneeHeight = thighs.length === 2 ? (thighs[0].end.y + thighs[1].end.y) * .5 : 0;
  const height = thighHeight - kneeHeight;
  const legs = new Set(thighNames.map(raw).filter(Boolean));
  const sleeves = sides.flatMap(side => {
    const elbow = bonePoint(side + 'LowerArm');
    const wrist = bonePoint(side + 'Hand');
    if (!elbow || !wrist) return [];
    const forearm = wrist.clone().sub(elbow);
    const length = forearm.length();
    if (length < 1e-5) return [];
    const middle = bonePoint(side + 'MiddleProximal');
    const end = middle ? middle.sub(wrist).multiplyScalar(1.65).add(wrist) : wrist.clone().addScaledVector(forearm, .55);
    return [{ hand: raw(side + 'Hand'), forearm: raw(side + 'LowerArm'), line: new Line3(wrist, end), length }];
  });
  const position = new Vector3();
  const nearest = new Vector3();
  const adjusted = new Vector3();
  const meshInverse = new Matrix4();
  const hipCenter = bonePoint('hips');
  const stance = thighs.length === 2 ? thighs[0].start.distanceTo(thighs[1].start) : 0;
  scene.traverse(mesh => {
    if (!mesh.isSkinnedMesh || (cover && mesh.name !== 'geometry_0')) return;
    const { position: vertices, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (!vertices || !skinIndex || !skinWeight) return;
    const bones = mesh.skeleton.bones;
    const pelvis = bones.indexOf(hips);
    const legIndices = new Set(robe ? bones.flatMap((bone, i) => legs.has(bone) ? [i] : []) : []);
    const wrists = new Map(sleeves.flatMap(sleeve => {
      const hand = bones.indexOf(sleeve.hand);
      const forearm = bones.indexOf(sleeve.forearm);
      return hand >= 0 && forearm >= 0 ? [[hand, { ...sleeve, joint: forearm }]] : [];
    }));
    const fitsSkirt = fittedSkirt && height > 1e-5 && stance > 1e-5 && pelvis >= 0;
    if (fitsSkirt) meshInverse.copy(mesh.matrixWorld).invert();
    let changed = false;
    let positionsChanged = false;
    for (let i = 0; i < vertices.count; i++) {
      const joints = axes.map(axis => skinIndex[axis](i));
      const adjustWeights = joints.some(joint => wrists.has(joint) || (pelvis >= 0 && legIndices.has(joint)));
      const pelvisSlot = fitsSkirt ? joints.indexOf(pelvis) : -1;
      if (!adjustWeights && pelvisSlot < 0) continue;
      position.fromBufferAttribute(vertices, i).applyMatrix4(mesh.matrixWorld);
      let skirt = 0;
      if (pelvis >= 0 && height > 1e-5 && position.y < thighHeight + height * .14 &&
          position.y > kneeHeight - height * .18 && joints.some(joint => legIndices.has(joint))) {
        const edge = Math.min(...thighs.map(line => capsuleDistance(line, position, nearest))) / height;
        skirt = MathUtils.smoothstep(edge, .25, .39) *
          (1 - MathUtils.smoothstep(position.y, thighHeight, thighHeight + height * .14)) *
          MathUtils.smoothstep(position.y, kneeHeight - height * .18, kneeHeight + height * .10);
      }
      if (pelvisSlot >= 0) {
        // Leave clearance in the front panel. Its pelvis-weighted surface sits just over the thighs.
        const hem = MathUtils.smoothstep(position.y, kneeHeight + height * .015, kneeHeight + height * .11) *
          (1 - MathUtils.smoothstep(position.y, thighHeight - height * .33, thighHeight - height * .16));
        const front = MathUtils.smoothstep((position.z - hipCenter.z) / height, .035, .12);
        const width = 1 - MathUtils.smoothstep(Math.abs(position.x - hipCenter.x) / stance, .95, 1.55);
        const fabric = MathUtils.smoothstep(skinWeight[axes[pelvisSlot]](i), .55, .94);
        const clearance = height * .18 * hem * front * width * fabric;
        if (clearance > 0) {
          adjusted.copy(position).z += clearance;
          adjusted.applyMatrix4(meshInverse);
          vertices.setXYZ(i, adjusted.x, adjusted.y, adjusted.z);
          positionsChanged = true;
        }
      }
      if (!adjustWeights) continue;
      const weights = new Map();
      let remapped = false;
      for (const [slot, joint] of joints.entries()) {
        const weight = skinWeight[axes[slot]](i);
        if (!(weight > 0)) continue;
        const sleeve = wrists.get(joint);
        const share = sleeve
          ? MathUtils.smoothstep(capsuleDistance(sleeve.line, position, nearest) / sleeve.length, .31, .56)
          : legIndices.has(joint) ? skirt : 0;
        weights.set(joint, (weights.get(joint) ?? 0) + weight * (1 - share));
        if (share > 0) {
          const anchor = sleeve?.joint ?? pelvis;
          weights.set(anchor, (weights.get(anchor) ?? 0) + weight * share);
          remapped = true;
        }
      }
      if (!remapped) continue;
      const kept = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const total = kept.reduce((sum, [, weight]) => sum + weight, 0);
      while (kept.length < 4) kept.push([0, 0]);
      skinIndex.setXYZW(i, ...kept.map(([joint]) => joint));
      skinWeight.setXYZW(i, ...kept.map(([, weight]) => weight / total));
      changed = true;
    }
    if (changed) skinIndex.needsUpdate = skinWeight.needsUpdate = true;
    if (positionsChanged) {
      vertices.needsUpdate = true;
      mesh.geometry.computeBoundingBox();
      mesh.geometry.computeBoundingSphere();
    }
  });
}

// DeepSeek's skirt has authored chains around the waist and no spring bones.
export function createSkirtMotion(vrm) {
  if (vrm.meta.name !== 'DeepSeek') return;
  const { scene, humanoid } = vrm;
  const skirt = [];
  scene.traverse(bone => {
    if (bone.isBone && /^Skirt_\d{2}_01$/u.test(bone.name)) {
      skirt.push({ bone, pivot: scene.worldToLocal(bone.getWorldPosition(new Vector3())), rest: bone.quaternion.clone(), angle: 0 });
    }
  });
  if (skirt.length < 8) return;
  const center = skirt.reduce((sum, segment) => sum.add(segment.pivot), new Vector3()).multiplyScalar(1 / skirt.length);
  const size = Math.max(...skirt.map(segment => segment.pivot.distanceTo(center)));
  if (size < 1e-5) return;
  const upper = new Vector3(), knee = new Vector3();
  const legs = sides.map(side => [humanoid.getNormalizedBoneNode(side + 'UpperLeg'), humanoid.getNormalizedBoneNode(side + 'LowerLeg')]);
  if (legs.some(leg => leg.some(bone => !bone))) return;
  const pitch = ([thigh, shin]) => {
    scene.worldToLocal(thigh.getWorldPosition(upper));
    scene.worldToLocal(shin.getWorldPosition(knee)).sub(upper);
    return Math.atan2(knee.z, -knee.y);
  };
  const [leftRest, rightRest] = legs.map(pitch);
  const sceneRotation = new Quaternion();
  const parentInverse = new Quaternion();
  const rotation = new Quaternion();
  const axis = new Vector3();
  for (const segment of skirt) {
    segment.front = MathUtils.clamp((segment.pivot.z - center.z) / size, -1, 1);
    segment.side = MathUtils.clamp(.5 + .65 * (segment.pivot.x - center.x) / size, 0, 1);
  }
  return (dt, active) => {
    const left = active ? pitch(legs[0]) - leftRest : 0;
    const right = active ? pitch(legs[1]) - rightRest : 0;
    scene.getWorldQuaternion(sceneRotation);
    for (const segment of skirt) {
      const { bone, rest, front, side } = segment;
      const bend = MathUtils.lerp(right, left, side);
      const target = bend * front > 0 ? -MathUtils.clamp(bend * Math.abs(front) * .62, -.28, .28) : 0;
      segment.angle = MathUtils.damp(segment.angle, target, 15, dt);
      bone.parent.getWorldQuaternion(parentInverse).invert();
      axis.set(1, 0, 0).applyQuaternion(sceneRotation).applyQuaternion(parentInverse);
      bone.quaternion.copy(rest).premultiply(rotation.setFromAxisAngle(axis, segment.angle));
    }
  };
}

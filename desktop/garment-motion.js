import { MathUtils, Quaternion, Vector3 } from 'three';
import { actions } from './actions.js';

const sides = ['left', 'right'];

export function garmentFootworkScale(vrm, action) {
  return actions[action]?.models?.['builtin:' + vrm?.meta.name]?.animation?.strideScale ?? 1;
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

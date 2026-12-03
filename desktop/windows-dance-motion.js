import { Quaternion, Vector3 } from 'three';
import { worldDirection } from './limb-ik.js';
import { sampleWindowsMotion, sampleWindowsFeet } from './windows-motion.js';

// Parameters are required: this module contains solvers, never choreography.
export function windowsDanceMotion(action, elapsed, strength, strideScale, stance, parameters) {
  const sample = sampleWindowsMotion(parameters, elapsed, parameters.seconds, { strength });
  const feet = parameters.feet && sampleWindowsFeet(parameters.feet, elapsed / parameters.seconds, strength, strideScale, stance);
  return { ...sample.inputs, x: sample.position[0], y: sample.position[1], yaw: sample.yaw, offsets: sample.offsets, feet };
}

function bend(joint, child, direction) {
  const current = worldDirection(joint, child).normalize();
  const parent = joint.parent.getWorldQuaternion(new Quaternion());
  const delta = new Quaternion().setFromUnitVectors(current, direction.normalize());
  joint.quaternion.copy(parent.clone().invert().multiply(delta).multiply(parent).multiply(joint.quaternion));
  joint.updateWorldMatrix(true, true);
}

export function aimWindowsLeg(upper, lower, end, target, poleDirection, limits) {
  const root = upper.getWorldPosition(new Vector3());
  const a = worldDirection(upper, lower).length(), b = worldDirection(lower, end).length();
  const reach = target.clone().sub(root), span = reach.length();
  if (Math.min(a, b, span) < 1e-5) return false;
  reach.divideScalar(span);
  const minimum = Math.sqrt(a * a + b * b + 2 * a * b * Math.cos(limits.maxKneeBend * Math.PI / 180));
  const distance = Math.max(minimum, Math.min(span, (a + b) * limits.reach));
  const along = (a * a - b * b + distance * distance) / (2 * distance);
  const height = Math.sqrt(Math.max(0, a * a - along * along));
  let pole = poleDirection.clone().addScaledVector(reach, -poleDirection.dot(reach));
  if (pole.lengthSq() < 1e-10) {
    pole = worldDirection(upper, lower).addScaledVector(reach, -worldDirection(upper, lower).dot(reach));
    if (pole.lengthSq() < 1e-10) pole = new Vector3().crossVectors(reach, Math.abs(reach.x) < .9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0));
  }
  pole.normalize();
  const hinge = root.clone().addScaledVector(reach, along).addScaledVector(pole, height);
  const endpoint = root.clone().addScaledVector(reach, distance);
  bend(upper, lower, hinge.clone().sub(root));
  bend(lower, end, endpoint.sub(hinge));
  return true;
}

export function createWindowsFootwork(rig, model) {
  const below = (node, ancestor) => {
    for (let parent = node?.parent; parent; parent = parent.parent) if (parent === ancestor) return true;
    return false;
  };
  const legs = ['right', 'left'].map(side => {
    const hip = rig[side + 'Leg'], knee = rig[side + 'Knee'], ankle = rig[side + 'Foot'];
    if (!hip || !knee || !ankle || !below(knee, hip) || !below(ankle, knee)) return;
    const length = worldDirection(hip, knee).length() + worldDirection(knee, ankle).length();
    if (length < 1e-5) return;
    return { side, hip, knee, ankle, length, anchor: ankle.getWorldPosition(new Vector3()),
      ground: ankle.getWorldQuaternion(new Quaternion()), rest: ankle.quaternion.clone() };
  });
  if (legs.some(leg => !leg)) return;
  const legLength = (legs[0].length + legs[1].length) / 2;
  const midpoint = legs[0].anchor.clone().add(legs[1].anchor).multiplyScalar(.5);
  const pivot = model.getWorldPosition(new Vector3());
  return {
    legLength, stance: legs[0].anchor.distanceTo(midpoint) / legLength,
    reset() { for (const leg of legs) leg.ankle.quaternion.copy(leg.rest); },
    apply(feet) {
      const limits = feet.constraints;
      const modelRotation = model.getWorldQuaternion(new Quaternion());
      const facing = new Vector3(...limits.kneeDirection).applyQuaternion(modelRotation);
      const front = new Vector3(0, 0, 1).applyQuaternion(modelRotation);
      const bodyYaw = Math.atan2(front.x, front.z);
      const clampAngle = (angle, limit) => Math.max(-limit, Math.min(limit, angle));
      for (const { side, hip, knee, ankle, anchor, ground } of legs) {
        const [x, y, z, pitch] = feet[side];
        const target = feet.constraints.mode === 'turn'
          ? anchor.clone().sub(pivot).applyAxisAngle(new Vector3(0, 1, 0), feet.heading[side]).add(pivot)
            .add(new Vector3(0, y * legLength, 0))
          : new Vector3(x, y, z).multiplyScalar(legLength).add(anchor);
        if (!aimWindowsLeg(hip, knee, ankle, target, facing, limits)) continue;
        const desired = feet.heading?.[side] ?? 0;
        const relative = Math.atan2(Math.sin(desired - bodyYaw), Math.cos(desired - bodyYaw));
        const yaw = bodyYaw + clampAngle(relative, limits.footYawLimit * Math.PI / 180);
        const heading = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw);
        const tilt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), clampAngle(pitch, limits.footPitchLimit * Math.PI / 180));
        const parent = ankle.parent.getWorldQuaternion(new Quaternion());
        ankle.quaternion.copy(parent.invert().multiply(heading).multiply(tilt).multiply(ground));
      }
    },
  };
}

import { Quaternion, Vector3 } from 'three';

export function worldDirection(from, to) {
  return to.getWorldPosition(new Vector3()).sub(from.getWorldPosition(new Vector3()));
}

function bend(joint, child, direction, weight) {
  const current = worldDirection(joint, child).normalize();
  const parent = joint.parent.getWorldQuaternion(new Quaternion());
  const delta = new Quaternion().setFromUnitVectors(current, direction.normalize());
  const goal = parent.clone().invert().multiply(delta).multiply(parent).multiply(joint.quaternion);
  joint.quaternion.slerp(goal, weight);
  joint.updateWorldMatrix(true, true);
}

export function aimLimb(upper, lower, end, target, bendDirection, weight = 1) {
  const root = upper.getWorldPosition(new Vector3());
  const upperLength = worldDirection(upper, lower).length();
  const lowerLength = worldDirection(lower, end).length();
  const reach = target.clone().sub(root);
  const span = reach.length();
  if (Math.min(upperLength, lowerLength, span) < 1e-5) return false;
  reach.divideScalar(span);
  const distance = Math.max(Math.abs(upperLength - lowerLength) + 1e-6, Math.min(span, (upperLength + lowerLength) * .995));
  const along = (upperLength ** 2 - lowerLength ** 2 + distance ** 2) / (2 * distance);
  const height = Math.sqrt(Math.max(0, upperLength ** 2 - along ** 2));
  const pole = bendDirection.clone().addScaledVector(reach, -bendDirection.dot(reach)).normalize();
  const hinge = root.clone().addScaledVector(reach, along).addScaledVector(pole, height);
  const endpoint = root.clone().addScaledVector(reach, distance);
  bend(upper, lower, hinge.clone().sub(root), weight);
  bend(lower, end, endpoint.sub(hinge), weight);
  return true;
}

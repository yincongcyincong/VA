import { Quaternion, Vector3 } from 'three';
import { worldDirection } from './limb-ik.js';

// Spread palm roll across the forearm to avoid pinching the skin at the
// wrist. Rolling around the forearm axis keeps the grip and wrist in place.
export function distributeWristTwist(lower, hand, rest, amount) {
  const axis = worldDirection(lower, hand).normalize();
  if (axis.lengthSq() < .5) return;
  const parent = hand.parent.getWorldQuaternion(new Quaternion());
  const localAxis = axis.clone().applyQuaternion(parent.clone().invert());
  const delta = hand.quaternion.clone().multiply(rest.clone().invert()).normalize();
  if (delta.w < 0) delta.set(-delta.x, -delta.y, -delta.z, -delta.w);
  const angle = 2 * Math.atan2(localAxis.x * delta.x + localAxis.y * delta.y + localAxis.z * delta.z, delta.w);
  if (Math.abs(angle) < 1e-5) return;
  const palm = hand.getWorldQuaternion(new Quaternion());
  const forearmAxis = axis.applyQuaternion(lower.parent.getWorldQuaternion(new Quaternion()).invert());
  lower.quaternion.premultiply(new Quaternion().setFromAxisAngle(forearmAxis, angle * amount));
  hand.quaternion.copy(hand.parent.getWorldQuaternion(parent).invert().multiply(palm));
}

export function createHandRig(rig, model, findFinger, basis) {
  const arms = {};
  const fingerRest = new Map();
  const forward = new Vector3(0, 0, 1).applyQuaternion(model.getWorldQuaternion(new Quaternion()));
  for (const [side, sign] of [['right', -1], ['left', 1]]) {
    const upper = rig[side + 'Arm'];
    const lower = rig[side + 'Elbow'];
    const hand = rig[side + 'Wrist'];
    if (!upper || !lower || !hand) continue;
    const middle = findFinger(side, 'middle');
    const index = findFinger(side, 'index');
    const little = findFinger(side, 'little');
    const forearm = worldDirection(lower, hand);
    const fingers = middle ? worldDirection(hand, middle) : forearm;
    const inverse = hand.getWorldQuaternion(new Quaternion()).invert();
    const thumbward = index && little ? worldDirection(little, index) : forward.clone().multiplyScalar(-1);
    const palm = new Vector3().crossVectors(fingers, thumbward).multiplyScalar(sign);
    if (palm.lengthSq() < 1e-8) palm.set(0, -1, 0);
    const fingerAxis = fingers.clone().applyQuaternion(inverse).normalize();
    const palmAxis = palm.applyQuaternion(inverse).normalize();
    const palmBasis = basis(fingerAxis, palmAxis).invert();
    const knuckles = ['index', 'middle', 'ring', 'little'].map(digit => findFinger(side, digit, 'Intermediate'));
    arms[side] = { upper, lower, hand, shoulder: rig[side + 'Shoulder'], palmBasis, fingerAxis, palmAxis,
      restWrist: hand.quaternion.clone(), sign, knuckles,
      palmLength: middle ? fingers.length() : forearm.length() * .38 };
  }

  function reset() {
    for (const [joint, rotation] of fingerRest) joint.quaternion.copy(rotation);
    fingerRest.clear();
  }

  function curl(arm, front, strength, base, step) {
    for (const [index, joint] of arm.knuckles.entries()) {
      if (!joint) continue;
      fingerRest.set(joint, joint.quaternion.clone());
      const localAxis = front.clone().applyQuaternion(joint.parent.getWorldQuaternion(new Quaternion()).invert());
      joint.quaternion.premultiply(new Quaternion().setFromAxisAngle(localAxis, arm.sign * (base + index * step) * strength));
    }
  }

  function followForearms({ frequency, phase, flex, roll, restFlex }, elapsed, strength) {
    for (const { lower, hand, fingerAxis, palmAxis, restWrist, sign } of Object.values(arms)) {
      const direction = worldDirection(lower, hand).normalize();
      if (direction.lengthSq() < 1e-8 || fingerAxis.lengthSq() < 1e-8) continue;
      const swing = Math.sin(elapsed * frequency + sign * phase);
      // Roll the forearm with the palm so wide rotations do not collect at the cuff.
      const parent = lower.parent.getWorldQuaternion(new Quaternion());
      const axis = direction.clone().applyQuaternion(parent.invert());
      lower.quaternion.premultiply(new Quaternion().setFromAxisAngle(axis, sign * roll * swing * strength));
      const wristParent = hand.parent.getWorldQuaternion(new Quaternion());
      const neutral = wristParent.clone().multiply(restWrist);
      const fingers = fingerAxis.clone().applyQuaternion(neutral);
      const alignment = new Quaternion().setFromUnitVectors(fingers, direction);
      const palm = palmAxis.clone().applyQuaternion(alignment.clone().multiply(neutral));
      const hinge = new Vector3().crossVectors(direction, palm).normalize();
      const angle = flex * swing + restFlex;
      const goal = new Quaternion().setFromAxisAngle(hinge, angle).multiply(alignment).multiply(neutral);
      hand.quaternion.slerp(wristParent.invert().multiply(goal), strength);
    }
  }

  function stabilizeWrists(amount) {
    for (const { lower, hand, restWrist } of Object.values(arms)) distributeWristTwist(lower, hand, restWrist, amount);
  }

  return { arms, reset, curl, followForearms, stabilizeWrists };
}

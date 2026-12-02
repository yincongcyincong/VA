import { Matrix4, Quaternion, Vector3 } from 'three';
import { aimLimb, worldDirection } from './limb-ik.js';
import { actions } from './actions.js';

export const waveSwing = seconds => Math.sin(seconds * 8.5);
export function releaseKiss(seconds) {
  const t = Math.max(0, Math.min(1, (seconds / actions.kiss.seconds - .42) / .24));
  return t * t * (3 - 2 * t);
}

function basis(direction, normal) {
  const x = direction.clone().normalize();
  const y = new Vector3().crossVectors(normal, x).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, new Vector3().crossVectors(x, y)));
}

export function armBindDrop(upper, lower) {
  if (!upper || !lower) return 0;
  const arm = worldDirection(upper, lower);
  return Math.max(0, Math.atan2(-arm.y, Math.hypot(arm.x, arm.z)));
}

function aimArm({ upper, lower, hand, palmBasis }, wrist, elbowOut, fingers, palm, weight) {
  if (!aimLimb(upper, lower, hand, wrist, elbowOut, weight)) return;
  const parent = hand.parent.getWorldQuaternion(new Quaternion());
  const facing = parent.invert().multiply(basis(fingers, palm)).multiply(palmBasis);
  hand.quaternion.slerp(facing, weight);
}

// Spread palm roll across the forearm to avoid pinching the skin at the
// wrist. Rolling around the forearm axis keeps the grip and wrist in place.
export function shareWristTwist(lower, hand, rest) {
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
  lower.quaternion.premultiply(new Quaternion().setFromAxisAngle(forearmAxis, angle * .8));
  hand.quaternion.copy(hand.parent.getWorldQuaternion(parent).invert().multiply(palm));
}

export function createHandGestures(rig, model, findFinger) {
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
    arms[side] = { upper, lower, hand, palmBasis, fingerAxis, palmAxis, restWrist: hand.quaternion.clone(), sign, knuckles,
      palmLength: middle ? fingers.length() : forearm.length() * .38 };
  }

  function reset() {
    for (const [joint, rotation] of fingerRest) joint.quaternion.copy(rotation);
    fingerRest.clear();
  }

  function curl(arm, front, strength) {
    for (const [index, joint] of arm.knuckles.entries()) {
      if (!joint) continue;
      fingerRest.set(joint, joint.quaternion.clone());
      const localAxis = front.clone().applyQuaternion(joint.parent.getWorldQuaternion(new Quaternion()).invert());
      joint.quaternion.premultiply(new Quaternion().setFromAxisAngle(localAxis, arm.sign * (.73 + index * .14) * strength));
    }
  }

  function danceHands(action, elapsed, strength) {
    for (const { lower, hand, fingerAxis, palmAxis, restWrist, sign } of Object.values(arms)) {
      const direction = worldDirection(lower, hand).normalize();
      if (direction.lengthSq() < 1e-8 || fingerAxis.lengthSq() < 1e-8) continue;
      const swing = Math.sin(elapsed * 4 + sign * .9);
      // Roll the forearm with the palm so wide rotations do not collect at the cuff.
      const parent = lower.parent.getWorldQuaternion(new Quaternion());
      const axis = direction.clone().applyQuaternion(parent.invert());
      lower.quaternion.premultiply(new Quaternion().setFromAxisAngle(axis, sign * .13 * swing * strength));
      const wristParent = hand.parent.getWorldQuaternion(new Quaternion());
      const neutral = wristParent.clone().multiply(restWrist);
      const fingers = fingerAxis.clone().applyQuaternion(neutral);
      const alignment = new Quaternion().setFromUnitVectors(fingers, direction);
      const palm = palmAxis.clone().applyQuaternion(alignment.clone().multiply(neutral));
      const hinge = new Vector3().crossVectors(direction, palm).normalize();
      const flex = (action === 'dance-arm-wave' ? .22 : .12) * swing - .065;
      const goal = new Quaternion().setFromAxisAngle(hinge, flex).multiply(alignment).multiply(neutral);
      hand.quaternion.slerp(wristParent.invert().multiply(goal), strength);
    }
  }

  function apply(action, elapsed, strength) {
    reset();
    if (strength && action.startsWith('dance')) {
      danceHands(action, elapsed, strength);
      return;
    }
    if (!strength || !['wave', 'pose-heart', 'kiss'].includes(action) || !arms.right) return;
    const rotation = model.getWorldQuaternion(new Quaternion());
    const vector = (x, y, z) => new Vector3(x, y, z).applyQuaternion(rotation);
    const front = vector(0, 0, 1);
    if (action === 'wave') {
      const arm = arms.right;
      const span = worldDirection(arm.upper, arm.lower).length() + worldDirection(arm.lower, arm.hand).length();
      const sway = waveSwing(elapsed);
      const target = arm.upper.getWorldPosition(new Vector3()).add(vector(span * (-.53 + sway * .065), span * .46, span * .32));
      aimArm(arm, target, vector(-.8, -.7, .05), vector(-.24 + sway * .32, 1, 0), front, strength);
    } else if (action === 'kiss' && rig.head) {
      const arm = arms.right;
      const span = worldDirection(arm.upper, arm.lower).length() + worldDirection(arm.lower, arm.hand).length();
      const release = releaseKiss(elapsed);
      const nearMouth = rig.head.getWorldPosition(new Vector3()).add(vector(-span * .13, -span * .09, span * .36));
      const outward = arm.upper.getWorldPosition(new Vector3()).add(vector(-span * .55, span * .24, span * .54));
      aimArm(arm, nearMouth.lerp(outward, release), vector(-1, -.75, 0),
        vector(.24 - .58 * release, 1 - .75 * release, .58 * release), vector(0, .35 + .65 * release, -.94 + .88 * release),
        strength);
    } else if (action === 'pose-heart' && arms.left) {
      const gap = (arms.right.palmLength + arms.left.palmLength) * .50;
      const center = arms.right.upper.getWorldPosition(new Vector3()).lerp(arms.left.upper.getWorldPosition(new Vector3()), .5);
      for (const arm of [arms.right, arms.left]) {
        const span = worldDirection(arm.upper, arm.lower).length() + worldDirection(arm.lower, arm.hand).length();
        const target = center.clone().add(vector(gap * arm.sign, -span * .28, span * .66));
        aimArm(arm, target, vector(arm.sign, -1, 0), vector(-arm.sign * .29, 1, 0),
          vector(arm.sign * .18, 0, 1), strength);
        curl(arm, front, strength);
      }
    }
  }

  function stabilizeWrists() {
    for (const { lower, hand, restWrist } of Object.values(arms)) shareWristTwist(lower, hand, restWrist);
  }

  return { apply, reset, stabilizeWrists };
}

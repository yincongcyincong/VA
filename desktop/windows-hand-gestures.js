import { Matrix4, Quaternion, Vector3 } from 'three';
import { aimLimb, worldDirection } from './limb-ik.js';
function basis(direction, normal) {
  const x = direction.clone().normalize();
  if (x.lengthSq() < 1e-10) return new Quaternion();
  const y = new Vector3().crossVectors(normal, x).normalize();
  if (y.lengthSq() < 1e-10) y.crossVectors(Math.abs(x.y) < .9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0), x).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, new Vector3().crossVectors(x, y)));
}

function aimArm({ upper, lower, hand, palmBasis }, wrist, elbowOut, fingers, palm, weight, wristWeight = 1) {
  if (!aimLimb(upper, lower, hand, wrist, elbowOut, weight)) return;
  const parent = hand.parent.getWorldQuaternion(new Quaternion());
  const facing = parent.invert().multiply(basis(fingers, palm)).multiply(palmBasis);
  hand.quaternion.slerp(facing, weight * wristWeight);
}

// Spread palm roll across the forearm to avoid pinching the skin at the
// wrist. Rolling around the forearm axis keeps the grip and wrist in place.
function shareWristTwist(lower, hand, rest, amount) {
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

export function createWindowsHandGestures(rig, model, findFinger) {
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

  function curl(arm, front, strength, parameters) {
    for (const [index, joint] of arm.knuckles.entries()) {
      if (!joint) continue;
      fingerRest.set(joint, joint.quaternion.clone());
      const localAxis = front.clone().applyQuaternion(joint.parent.getWorldQuaternion(new Quaternion()).invert());
      joint.quaternion.premultiply(new Quaternion().setFromAxisAngle(localAxis, arm.sign * (parameters.curl + index * parameters.curlStep) * strength));
    }
  }

  function danceHands(parameters, elapsed, strength) {
    for (const { lower, hand, fingerAxis, palmAxis, restWrist, sign } of Object.values(arms)) {
      const direction = worldDirection(lower, hand).normalize();
      if (direction.lengthSq() < 1e-8 || fingerAxis.lengthSq() < 1e-8) continue;
      const swing = Math.sin(elapsed * parameters.frequency + sign * parameters.phase);
      // Roll the forearm with the palm so wide rotations do not collect at the cuff.
      const parent = lower.parent.getWorldQuaternion(new Quaternion());
      const axis = direction.clone().applyQuaternion(parent.invert());
      lower.quaternion.premultiply(new Quaternion().setFromAxisAngle(axis, sign * parameters.forearmRoll * swing * strength));
      const wristParent = hand.parent.getWorldQuaternion(new Quaternion());
      const neutral = wristParent.clone().multiply(restWrist);
      const fingers = fingerAxis.clone().applyQuaternion(neutral);
      const alignment = new Quaternion().setFromUnitVectors(fingers, direction);
      const palm = palmAxis.clone().applyQuaternion(alignment.clone().multiply(neutral));
      const hinge = new Vector3().crossVectors(direction, palm).normalize();
      const flex = parameters.flex * swing + parameters.bias;
      const goal = new Quaternion().setFromAxisAngle(hinge, flex).multiply(alignment).multiply(neutral);
      hand.quaternion.slerp(wristParent.invert().multiply(goal), strength);
    }
  }

  function apply(parameters, elapsed, strength, progress) {
    reset();
    if (!parameters || !strength) return;
    if (parameters.kind === 'dance') { danceHands(parameters, elapsed, strength); return; }
    const rotation = model.getWorldQuaternion(new Quaternion());
    const vector = values => new Vector3(...values).applyQuaternion(rotation);
    const swing = Math.sin(elapsed * parameters.frequency);
    const t = Math.max(0, Math.min(1, (progress - parameters.release[0]) / parameters.release[1]));
    const back = parameters.return ? Math.max(0, Math.min(1, (progress - parameters.return[0]) / parameters.return[1])) : 0;
    const release = t * t * (3 - 2 * t) * (1 - back * back * (3 - 2 * back));
    const center = arms.right && arms.left ? arms.right.upper.getWorldPosition(new Vector3())
      .lerp(arms.left.upper.getWorldPosition(new Vector3()), .5) : undefined;
    const gap = (arms.right?.palmLength + arms.left?.palmLength) * (parameters.gap ?? 0);
    for (const [side, setting] of Object.entries(parameters.arms)) {
      const arm = arms[side];
      if (!arm) continue;
      const span = worldDirection(arm.upper, arm.lower).length() + worldDirection(arm.lower, arm.hand).length();
      const anchor = name => name === 'head' ? rig.head?.getWorldPosition(new Vector3())
        : name === 'center' ? center?.clone() : arm.upper.getWorldPosition(new Vector3());
      const makeTarget = (name, values) => anchor(name)?.add(vector(values).multiplyScalar(span));
      const target = makeTarget(setting.anchor, setting.target);
      if (!target) continue;
      if (setting.swing) target.addScaledVector(vector(setting.swing), span * swing);
      if (setting.gap) target.add(vector([gap * setting.gap, 0, 0]));
      const fingers = vector(setting.fingers), palm = vector(setting.palm);
      if (setting.fingerSwing) fingers.addScaledVector(vector(setting.fingerSwing), swing);
      if (setting.endAnchor) {
        const end = makeTarget(setting.endAnchor, setting.endTarget);
        if (!end) continue;
        target.lerp(end, release); fingers.lerp(vector(setting.endFingers), release); palm.lerp(vector(setting.endPalm), release);
      }
      aimArm(arm, target, vector(setting.elbow), fingers, palm, strength, setting.wristWeight);
      if (parameters.curl) curl(arm, vector([0, 0, 1]), strength, parameters);
    }
  }

  function stabilizeWrists(amount) {
    for (const { lower, hand, restWrist } of Object.values(arms)) shareWristTwist(lower, hand, restWrist, amount);
  }

  return { apply, reset, stabilizeWrists };
}

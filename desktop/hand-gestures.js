import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { aimLimb, worldDirection } from './limb-ik.js';
export function handTiming(settings, elapsed, duration) {
  const swing = Math.sin(elapsed * (settings?.frequency ?? 0));
  const progress = duration > 0 ? elapsed / duration : 0;
  const ramp = ([start, width] = []) => width && duration > 0 ? MathUtils.smoothstep(progress, start, start + width) : 0;
  return { swing, release: ramp(settings?.release) * (1 - ramp(settings?.return)) };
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

function orientHand({ hand, palmBasis }, fingers, palm, weight) {
  const parent = hand.parent.getWorldQuaternion(new Quaternion());
  const facing = parent.invert().multiply(basis(fingers, palm)).multiply(palmBasis);
  hand.quaternion.slerp(facing, weight);
}

function aimArm(arm, wrist, elbowOut, fingers, palm, weight) {
  if (aimLimb(arm.upper, arm.lower, arm.hand, wrist, elbowOut, weight)) {
    orientHand(arm, fingers, palm, weight);
  }
}

// Spread palm roll across the forearm to avoid pinching the skin at the
// wrist. Rolling around the forearm axis keeps the grip and wrist in place.
export function shareWristTwist(lower, hand, rest, weight = 1) {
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
  lower.quaternion.premultiply(new Quaternion().setFromAxisAngle(forearmAxis, angle * .8 * weight));
  hand.quaternion.copy(hand.parent.getWorldQuaternion(parent).invert().multiply(palm));
}

function liftClavicle({ shoulder, sign }, front, lift) {
  if (!shoulder) return;
  const axis = front.clone().applyQuaternion(shoulder.parent.getWorldQuaternion(new Quaternion()).invert());
  shoulder.quaternion.premultiply(new Quaternion().setFromAxisAngle(axis, sign * lift));
}

function guideReach(arm, reachSettings, facing, strength) {
  const { upper, lower, hand, sign } = arm;
  const upperSegment = worldDirection(upper, lower);
  const span = upperSegment.length() + worldDirection(lower, hand).length();
  const inverse = facing.clone().invert();
  const reach = worldDirection(upper, hand).applyQuaternion(inverse);
  // Keep the arm in front while letting a lowered arm straighten further.
  const { max, loweredMax, loweredRange, front: minimumFront, lift, liftScale, liftBase, bend } = reachSettings;
  const lowered = MathUtils.smoothstep(-reach.y / span, ...loweredRange);
  reach.z = Math.max(reach.z, span * minimumFront);
  reach.clampLength(0, span * MathUtils.lerp(max, loweredMax, lowered));
  const front = new Vector3(0, 0, 1).applyQuaternion(facing);
  const raise = Math.max(0, upperSegment.normalize().applyQuaternion(inverse).y + liftBase);
  liftClavicle(arm, front, Math.min(lift, raise * liftScale) * strength);
  const target = upper.getWorldPosition(new Vector3()).add(reach.applyQuaternion(facing));
  const pole = new Vector3(sign * bend[0], bend[1], bend[2]).applyQuaternion(facing);
  aimLimb(upper, lower, hand, target, pole, strength);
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
    arms[side] = { upper, lower, hand, shoulder: rig[side + 'Shoulder'], palmBasis, fingerAxis, palmAxis,
      restWrist: hand.quaternion.clone(), sign, knuckles,
      palmLength: middle ? fingers.length() : forearm.length() * .38 };
  }

  function reset() {
    for (const [joint, rotation] of fingerRest) joint.quaternion.copy(rotation);
    fingerRest.clear();
  }

  function curl(arm, front, strength, [base, step]) {
    for (const [index, joint] of arm.knuckles.entries()) {
      if (!joint) continue;
      fingerRest.set(joint, joint.quaternion.clone());
      const localAxis = front.clone().applyQuaternion(joint.parent.getWorldQuaternion(new Quaternion()).invert());
      joint.quaternion.premultiply(new Quaternion().setFromAxisAngle(localAxis, arm.sign * (base + index * step) * strength));
    }
  }

  function followForearms(settings, elapsed, strength) {
    for (const { lower, hand, fingerAxis, palmAxis, restWrist, sign } of Object.values(arms)) {
      const direction = worldDirection(lower, hand).normalize();
      if (direction.lengthSq() < 1e-8 || fingerAxis.lengthSq() < 1e-8) continue;
      const swing = Math.sin(elapsed * settings.frequency + sign * settings.phase);
      // Roll the forearm with the palm so wide rotations do not collect at the cuff.
      const parent = lower.parent.getWorldQuaternion(new Quaternion());
      const axis = direction.clone().applyQuaternion(parent.invert());
      lower.quaternion.premultiply(new Quaternion().setFromAxisAngle(axis, sign * settings.roll * swing * strength));
      const wristParent = hand.parent.getWorldQuaternion(new Quaternion());
      const neutral = wristParent.clone().multiply(restWrist);
      const fingers = fingerAxis.clone().applyQuaternion(neutral);
      const alignment = new Quaternion().setFromUnitVectors(fingers, direction);
      const palm = palmAxis.clone().applyQuaternion(alignment.clone().multiply(neutral));
      const hinge = new Vector3().crossVectors(direction, palm).normalize();
      const flex = settings.flex * swing + settings.restFlex;
      const goal = new Quaternion().setFromAxisAngle(hinge, flex).multiply(alignment).multiply(neutral);
      hand.quaternion.slerp(wristParent.invert().multiply(goal), strength);
    }
  }

  function apply(settings, elapsed, strength, duration) {
    reset();
    if (!strength || !settings) return;
    const rotation = model.getWorldQuaternion(new Quaternion());
    if (settings.mode === 'follow') {
      if (settings.reach) for (const arm of Object.values(arms)) guideReach(arm, settings.reach, rotation, strength);
      followForearms(settings, elapsed, strength);
      return;
    }
    const { swing, release } = handTiming(settings, elapsed, duration);
    const front = new Vector3(0, 0, 1).applyQuaternion(rotation);
    const origins = {
      head: rig.head?.getWorldPosition(new Vector3()),
      center: arms.right && arms.left && arms.right.upper.getWorldPosition(new Vector3())
        .lerp(arms.left.upper.getWorldPosition(new Vector3()), .5),
    };
    for (const [side, arm] of Object.entries(arms)) {
      const aim = settings[side] ?? settings.mirror;
      if (!aim) continue;
      const sign = settings[side] ? 1 : arm.sign;
      const vector = ([x, y, z]) => new Vector3(x * sign, y, z);
      const blendVector = (base, swingShape, releaseShape) => {
        const value = vector(base);
        if (swingShape) value.addScaledVector(vector(swingShape), swing);
        if (releaseShape) value.addScaledVector(vector(releaseShape), release);
        return value.applyQuaternion(rotation);
      };
      const span = worldDirection(arm.upper, arm.lower).length() + worldDirection(arm.lower, arm.hand).length();
      const point = ({ anchor, offset, swing: shift, gap }) => {
        const origin = anchor === 'shoulder' ? arm.upper.getWorldPosition(new Vector3()) : origins[anchor];
        if (!origin) return;
        const target = blendVector(offset, shift).multiplyScalar(span);
        if (gap && arms.right && arms.left) target.addScaledVector(
          vector([gap, 0, 0]).applyQuaternion(rotation), arms.right.palmLength + arms.left.palmLength);
        return target.add(origin);
      };
      if (aim.clavicle) liftClavicle(arm, front, aim.clavicle * strength);
      const target = point(aim.from);
      const releasePoint = aim.to && point(aim.to);
      if (!target || (aim.to && !releasePoint)) continue;
      if (releasePoint) target.lerp(releasePoint, release);
      const bend = vector(aim.bend).applyQuaternion(rotation);
      const palm = blendVector(aim.palm, undefined, aim.palmRelease);
      if (aim.forearmFacing !== undefined) {
        if (aimLimb(arm.upper, arm.lower, arm.hand, target, bend, strength)) {
          const forearm = worldDirection(arm.lower, arm.hand).normalize();
          const sweep = front.clone().cross(forearm).normalize();
          orientHand(arm, forearm.addScaledVector(sweep, swing * aim.forearmFacing), palm, strength);
        }
      } else {
        aimArm(arm, target, bend, blendVector(aim.fingers, aim.fingerSwing, aim.fingerRelease), palm, strength);
      }
      if (aim.roll) shareWristTwist(arm.lower, arm.hand, arm.restWrist, strength);
      if (aim.curl) curl(arm, front, strength, aim.curl);
    }
  }

  function stabilizeWrists(weight = 1) {
    for (const { lower, hand, restWrist } of Object.values(arms)) shareWristTwist(lower, hand, restWrist, weight);
  }

  return { apply, reset, stabilizeWrists };
}

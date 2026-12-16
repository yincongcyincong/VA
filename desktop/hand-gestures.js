import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { aimLimb, worldDirection } from './limb-ik.js';
import { createHandRig, distributeWristTwist } from './hand-rig.js';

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

const wristTwistFraction = .8;

export function shareWristTwist(lower, hand, rest, weight = 1) {
  distributeWristTwist(lower, hand, rest, wristTwistFraction * weight);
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
  const { arms, reset, curl, followForearms, stabilizeWrists } = createHandRig(rig, model, findFinger, basis);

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
      if (aim.curl) curl(arm, front, strength, ...aim.curl);
    }
  }

  return { apply, reset, stabilizeWrists: (weight = 1) => stabilizeWrists(wristTwistFraction * weight) };
}

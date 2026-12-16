import { Matrix4, Quaternion, Vector3 } from 'three';
import { aimLimb, worldDirection } from './limb-ik.js';
import { createHandRig } from './hand-rig.js';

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

export function createWindowsHandGestures(rig, model, findFinger) {
  const { arms, reset, curl, followForearms, stabilizeWrists } = createHandRig(rig, model, findFinger, basis);

  function apply(parameters, elapsed, strength, progress) {
    reset();
    if (!parameters || !strength) return;
    if (parameters.kind === 'dance') {
      const { frequency, phase, flex, forearmRoll, bias } = parameters;
      followForearms({ frequency, phase, flex, roll: forearmRoll, restFlex: bias }, elapsed, strength);
      return;
    }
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
      if (parameters.curl) curl(arm, vector([0, 0, 1]), strength, parameters.curl, parameters.curlStep);
    }
  }

  return { apply, reset, stabilizeWrists };
}

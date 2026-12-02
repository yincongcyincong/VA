import { Quaternion, Vector3 } from 'three';
import { aimLimb, worldDirection } from './limb-ik.js';

const forward = new Vector3(0, 0, 1);
const pitchAxis = new Vector3(1, 0, 0);
const vertical = new Vector3(0, 1, 0);

function isBelow(bone, ancestor) {
  for (let parent = bone?.parent; parent; parent = parent.parent) {
    if (parent === ancestor) return true;
  }
  return false;
}

export function createFootwork(rig, model) {
  const legs = ['right', 'left'].map(side => {
    const hip = rig[side + 'Leg'];
    const knee = rig[side + 'Knee'];
    const ankle = rig[side + 'Foot'];
    if (!hip || !knee || !ankle || !isBelow(knee, hip) || !isBelow(ankle, knee)) return;
    const length = worldDirection(hip, knee).length() + worldDirection(knee, ankle).length();
    if (length < 1e-5) return;
    return { side, hip, knee, ankle, length, anchor: ankle.getWorldPosition(new Vector3()),
      groundRotation: ankle.getWorldQuaternion(new Quaternion()), rest: ankle.quaternion.clone() };
  });
  if (legs.some(leg => !leg)) return;
  const legLength = (legs[0].length + legs[1].length) / 2;

  return {
    legLength,
    stance: legs[0].anchor.distanceTo(legs[1].anchor) / (2 * legLength),
    reset() {
      for (const { ankle, rest } of legs) ankle.quaternion.copy(rest);
    },
    apply(feet) {
      const facing = forward.clone().applyQuaternion(model.getWorldQuaternion(new Quaternion()));
      const heading = Math.atan2(facing.x, facing.z);
      for (const { side, hip, knee, ankle, anchor, groundRotation } of legs) {
        const [x, y, z, pitch] = feet[side];
        // Contacts stay in scene coordinates while the hips move or turn.
        const target = new Vector3(x, y, z).multiplyScalar(legLength).add(anchor);
        if (!aimLimb(hip, knee, ankle, target, facing)) continue;
        const anklePitch = new Quaternion().setFromAxisAngle(pitchAxis, pitch);
        // A raised foot can follow the body turn while a planted foot keeps its heading.
        const lift = Math.min(1, y / .075);
        const ankleYaw = new Quaternion().setFromAxisAngle(vertical, feet.heading?.[side] ?? heading * lift * lift);
        const parent = ankle.parent.getWorldQuaternion(new Quaternion());
        ankle.quaternion.copy(parent.invert().multiply(ankleYaw).multiply(anklePitch).multiply(groundRotation));
      }
    },
  };
}

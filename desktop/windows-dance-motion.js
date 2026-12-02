import { Quaternion, Vector3 } from 'three';
import { aimLimb, worldDirection } from './limb-ik.js';

export { groundedDanceMotion as windowsDanceMotion } from './grounded-dance-motion.js';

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
  return {
    legLength, stance: legs[0].anchor.distanceTo(midpoint) / legLength,
    reset() { for (const leg of legs) leg.ankle.quaternion.copy(leg.rest); },
    apply(feet) {
      const facing = new Vector3(0, 0, 1).applyQuaternion(model.getWorldQuaternion(new Quaternion()));
      for (const { side, hip, knee, ankle, anchor, ground } of legs) {
        const [x, y, z, pitch] = feet[side];
        const target = new Vector3(x, y, z).multiplyScalar(legLength).add(anchor);
        if (!aimLimb(hip, knee, ankle, target, facing)) continue;
        const heading = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), feet.heading?.[side] ?? 0);
        const tilt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), pitch);
        const parent = ankle.parent.getWorldQuaternion(new Quaternion());
        ankle.quaternion.copy(parent.invert().multiply(heading).multiply(tilt).multiply(ground));
      }
    },
  };
}

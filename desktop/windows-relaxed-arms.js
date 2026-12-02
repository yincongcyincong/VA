import { Quaternion, Vector3 } from 'three';

const relaxedMotions = new Set(['idle', 'idle-look', 'idle-shift']);

// Align by the rig's actual joint directions, so both T-pose and A-pose models
// rest in an open A-pose without forward reach or bind-axis assumptions.
export function createWindowsRelaxedArms(rig, model) {
  const segments = [['right', -1], ['left', 1]].flatMap(([side, sign]) => [
    [rig[side + 'Arm'], rig[side + 'Elbow'], sign],
    [rig[side + 'Elbow'], rig[side + 'Wrist'], sign],
  ]).filter(([bone, child]) => bone && child);
  const down = new Vector3();
  const start = new Vector3(), direction = new Vector3();
  const rotation = new Quaternion(), parent = new Quaternion(), swing = new Quaternion();
  const facing = new Quaternion();
  return (motion, speaking = false) => {
    if (speaking || !relaxedMotions.has(motion)) return;
    if (model) model.getWorldQuaternion(facing);
    for (const [bone, child, sign] of segments) {
      down.set(sign * Math.sin(.65), -Math.cos(.65), 0).applyQuaternion(facing);
      direction.copy(child.getWorldPosition(direction)).sub(bone.getWorldPosition(start));
      if (direction.lengthSq() < 1e-10) continue;
      swing.setFromUnitVectors(direction.normalize(), down);
      bone.getWorldQuaternion(rotation);
      if (bone.parent) bone.parent.getWorldQuaternion(parent).invert();
      else parent.identity();
      bone.quaternion.copy(parent.multiply(swing).multiply(rotation));
      bone.updateWorldMatrix(false, true);
    }
  };
}

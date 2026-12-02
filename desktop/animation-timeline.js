import { Euler, MathUtils, Quaternion, Vector4 } from 'three';

function sample(track, progress, target) {
  const next = track.findIndex(key => key.at > progress);
  if (next === 0) return target.copy(track[0].value);
  if (next < 0) return target.copy(track.at(-1).value);
  const from = track[next - 1], to = track[next];
  const fraction = (progress - from.at) / (to.at - from.at);
  target.copy(from.value);
  return target.isQuaternion ? target.slerp(to.value, fraction) : target.lerp(to.value, fraction);
}

export function createAnimationTimeline(timeline, bones) {
  const rotations = new Map();
  const root = [];
  for (const { at, bones: frame = {}, root: offset } of timeline.keyframes) {
    for (const [name, values] of Object.entries(frame)) {
      const bone = bones.get(name);
      if (!bone) continue;
      const track = rotations.get(bone) ?? [];
      const value = values.length === 4 ? new Quaternion().fromArray(values).normalize() :
        new Quaternion().setFromEuler(new Euler(...values.map(MathUtils.degToRad), bone.rotation.order));
      track.push({ at, value });
      rotations.set(bone, track);
    }
    if (offset) root.push({ at, value: new Vector4(...offset) });
  }
  const rotation = new Quaternion();
  const offset = new Vector4();
  return {
    apply(progress, weight, remember) {
      for (const [bone, track] of rotations) {
        remember(bone);
        bone.quaternion.slerp(sample(track, progress, rotation), weight);
      }
      if (root.length) return sample(root, progress, offset).multiplyScalar(weight);
    },
  };
}

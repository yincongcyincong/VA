import { actions } from './actions.js';
import { danceMotion } from './dance-motion.js';

const turn = Math.PI * 2;
const ease = t => t * t * t * (10 + t * (-15 + 6 * t));
const clamp = x => Math.max(0, Math.min(1, x));

function step(track, beat, lift, strength) {
  const phase = Math.max(0, beat) % (track.length - 1);
  const index = Math.floor(phase), t = phase - index;
  const start = track[index], end = track[index + 1];
  // Equal coordinates are a held contact even when the arrays are distinct.
  const moving = start.some((value, axis) => value !== end[axis]);
  const arc = moving ? Math.sin(Math.PI * t) ** 2 : 0;
  const position = start.map((value, axis) => (value + (end[axis] - value) * ease(t)) * strength);
  position[1] += arc * lift * strength;
  return [...position, arc * .12 * strength];
}

function spinFeet(time, duration, strength, stance, { beats = 16, turns = 1, lift = .09, pitch = .10 }) {
  const beat = clamp(time / duration) * beats;
  const index = Math.min(beats - 1, Math.floor(beat)), t = Math.min(1, beat - index);
  const angle = count => turn * turns * ease(clamp(count / (beats - 1)));
  const feet = { heading: {} };
  for (const [side, sign, parity] of [['right', -1, 0], ['left', 1, 1]]) {
    const moving = index % 2 === parity;
    const last = Math.max(0, index - (moving ? 1 : 0));
    const from = angle(last), to = moving ? angle(index + 1) : from;
    const heading = from + (to - from) * ease(t);
    const arc = moving ? Math.sin(Math.PI * t) ** 2 : 0;
    feet[side] = [sign * stance * (Math.cos(heading) - 1) * strength,
      arc * lift * strength, -sign * stance * Math.sin(heading) * strength, arc * pitch * strength];
    feet.heading[side] = heading;
  }
  return feet;
}

export function groundedDanceMotion(action, elapsed, strength, strideScale = 1, stance = .11, preset = actions[action]?.animation, duration = actions[action]?.seconds) {
  const pose = danceMotion(action, elapsed, strength, strideScale, stance, preset);
  const routine = preset?.dance?.ground;
  if (!strength || !routine) return pose;
  const beat = Math.max(0, elapsed) / duration * (routine.beats ?? 16);
  const feet = routine.spin ? spinFeet(elapsed, duration, strength, stance, routine) : {
    right: step(routine.track.right, beat, routine.lift, strength * strideScale),
    left: step(routine.track.left, beat, routine.lift, strength * strideScale),
  };
  const balance = Math.tanh((feet.right[1] - feet.left[1]) / .04);
  const leftLoad = .5 + .45 * balance, rightLoad = 1 - leftLoad;
  feet.shift = feet.right[0] * rightLoad + feet.left[0] * leftLoad + .075 * balance * strength;
  feet.advance = .4 * (feet.right[2] * rightLoad + feet.left[2] * leftLoad);
  feet.sink = (.035 + .018 * Math.sin(beat * Math.PI) ** 2 +
    (routine.bounce ?? 0) * Math.sin(beat * Math.PI / 2) ** 2) * strength;
  const yaw = routine.spin ? turn * (routine.turns ?? 1) * ease(clamp(elapsed / duration))
    : Math.max(-.30, Math.min(.30, pose.yaw));
  // Pelvis movement now comes from support-foot loading, never free x/y drift.
  return { ...pose, x: 0, y: 0, yaw, feet };
}

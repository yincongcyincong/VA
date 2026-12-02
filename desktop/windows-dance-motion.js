import { Quaternion, Vector3 } from 'three';
import { actions } from './actions.js';
import { danceMotion } from './dance-motion.js';
import { aimLimb, worldDirection } from './limb-ik.js';

const turn = Math.PI * 2;
const home = [0, 0, 0];
const ease = t => t * t * t * (10 + t * (-15 + 6 * t));
const clamp = x => Math.max(0, Math.min(1, x));
const paired = (right, left) => ({ right: [home, right, home, home, home], left: [home, home, home, left, home] });
const side = {
  right: [home, [-.14, 0, 0], [-.14, 0, 0], [-.14, 0, 0], home, home, [.09, 0, 0], home, home],
  left: [home, home, [-.09, 0, 0], home, home, [.14, 0, 0], [.14, 0, 0], [.14, 0, 0], home],
};
const routines = {
  dance: { beats: 16, lift: .11, track: paired([-.045, 0, .08], [.045, 0, .08]) },
  'dance-side': { beats: 16, lift: .095, track: side },
  'dance-bounce': { beats: 16, lift: .09, track: paired([0, 0, .04], [0, 0, .04]) },
  'dance-sway': { beats: 16, lift: .085, track: paired([-.07, 0, 0], [.07, 0, 0]) },
  'dance-arm-wave': { beats: 12, lift: .09, track: paired([-.035, 0, -.08], [.035, 0, -.08]) },
  'dance-twist': { beats: 16, lift: .10, track: paired([-.05, 0, -.09], [.05, 0, -.09]) },
  'dance-step-touch': { beats: 16, lift: .095, track: side },
  'dance-knee-lift': { beats: 16, lift: .035, track: paired([-.015, .18, .17], [.015, .18, .17]) },
  'dance-front-back': { beats: 16, lift: .10, track: {
    right: [home, [0, 0, .18], home, [0, 0, -.12], home, home, home, home, home],
    left: [home, home, home, home, home, [0, 0, .18], home, [0, 0, -.12], home],
  } },
};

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

function spinFeet(time, duration, strength, stance) {
  const beats = 16, beat = clamp(time / duration) * beats;
  const index = Math.min(beats - 1, Math.floor(beat)), t = Math.min(1, beat - index);
  const angle = count => turn * ease(clamp(count / (beats - 1)));
  const feet = { heading: {} };
  for (const [side, sign, parity] of [['right', -1, 0], ['left', 1, 1]]) {
    const moving = index % 2 === parity;
    const last = Math.max(0, index - (moving ? 1 : 0));
    const from = angle(last), to = moving ? angle(index + 1) : from;
    const heading = from + (to - from) * ease(t);
    const arc = moving ? Math.sin(Math.PI * t) ** 2 : 0;
    feet[side] = [sign * stance * (Math.cos(heading) - 1) * strength,
      arc * .09 * strength, -sign * stance * Math.sin(heading) * strength, arc * .10 * strength];
    feet.heading[side] = heading;
  }
  return feet;
}

export function windowsDanceMotion(action, elapsed, strength, strideScale = 1, stance = .11) {
  const pose = danceMotion(action, elapsed, strength, strideScale);
  const routine = routines[action];
  if (!strength || (!routine && action !== 'dance-spin')) return pose;
  const duration = actions[action].seconds;
  const beat = Math.max(0, elapsed) / duration * (routine?.beats ?? 16);
  const feet = action === 'dance-spin' ? spinFeet(elapsed, duration, strength, stance) : {
    right: step(routine.track.right, beat, routine.lift, strength * strideScale),
    left: step(routine.track.left, beat, routine.lift, strength * strideScale),
  };
  const balance = Math.tanh((feet.right[1] - feet.left[1]) / .04);
  const leftLoad = .5 + .45 * balance, rightLoad = 1 - leftLoad;
  feet.shift = feet.right[0] * rightLoad + feet.left[0] * leftLoad + .075 * balance * strength;
  feet.advance = .4 * (feet.right[2] * rightLoad + feet.left[2] * leftLoad);
  feet.sink = (.035 + .018 * Math.sin(beat * Math.PI) ** 2 +
    (action === 'dance-bounce' ? .045 * Math.sin(beat * Math.PI / 2) ** 2 : 0)) * strength;
  const yaw = action === 'dance-spin' ? turn * ease(clamp(elapsed / duration))
    : Math.max(-.30, Math.min(.30, pose.yaw));
  // Pelvis movement now comes from support-foot loading, never free x/y drift.
  return { ...pose, x: 0, y: 0, yaw, feet };
}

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

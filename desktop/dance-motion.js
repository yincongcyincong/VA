import { actions } from './actions.js';
import { compileChannels, compileCurve, sampleChannels } from './motion-curves.js';

const still = {
  sway: 0, pulse: 0, rightStep: 0, leftStep: 0, rightLift: 0, leftLift: 0,
  x: 0, y: 0, yaw: 0,
};
const inputs = ['elapsed', 'strength'];
const keys = Object.keys(still);
const samples = new WeakMap();

export function compileDance(dance) {
  if (!dance) return;
  const existing = samples.get(dance);
  if (existing) return existing;
  const channels = compileChannels(dance.channels, inputs, 'dance.channels');
  const scope = new Set([...inputs, ...channels.map(([key]) => key)]);
  const curves = Object.entries(dance.pose ?? {}).map(([key, value]) => {
    if (!keys.includes(key)) throw new Error(`未知的舞步输出 ${key}。`);
    return [key, compileCurve(value, scope, 'dance.pose.' + key)];
  });
  const bones = Object.entries(dance.bones ?? {}).map(([joint, values]) =>
    [joint, values.map(value => compileCurve(value, scope, 'dance.bones.' + joint))]);
  if (dance.feet && !scope.has('beat')) throw new Error('dance.feet 需要名为 beat 的曲线。');
  const result = { channels, curves, bones };
  samples.set(dance, result);
  return result;
}

function danceFeet(steps, beat, lift, strength) {
  function sample(track) {
    const phase = Math.max(0, beat) % (track.length - 1);
    const index = Math.floor(phase);
    const start = track[index], end = track[index + 1], t = phase - index;
    const ease = t ** 3 * (10 + t * (-15 + 6 * t));
    const moving = start.some((value, axis) => value !== end[axis] || (steps.accentHeld && value !== 0));
    const arc = moving ? Math.sin(t * Math.PI) ** 2 : 0;
    const [x, y, z] = start.map((value, axis) => (value + (end[axis] - value) * ease) * strength);
    return [x, y + arc * lift * strength, z, y * .85 + arc * .17 * strength];
  }
  const right = sample(steps.right);
  const left = sample(steps.left);
  const liftBalance = (right[1] - left[1]) / .075;
  const leftLoad = .5 + .38 * Math.tanh(liftBalance);
  const rightLoad = 1 - leftLoad;
  return {
    right, left,
    shift: right[0] * rightLoad + left[0] * leftLoad + (leftLoad - .5) * .13 * strength,
    advance: .58 * (right[2] * rightLoad + left[2] * leftLoad),
    sink: .016 * strength + Math.max(right[1], left[1]) * .025,
  };
}

export function danceMotion(action, elapsed, strength, strideScale = 1, _stance, preset = actions[action]?.animation) {
  const routine = preset?.dance;
  if (!strength || !routine) return still;
  const { channels, curves, bones } = compileDance(routine);
  const context = sampleChannels(channels, { elapsed, strength });
  const pose = { ...still };
  for (const [key, curve] of curves) pose[key] = curve(context);
  if (bones.length) pose.offsets = Object.fromEntries(bones.map(([joint, values]) =>
    [joint, values.map(curve => curve(context) * strength)]));
  if (routine.feet) pose.feet = danceFeet(routine.feet, context.beat, routine.feet.lift, strength * strideScale);
  return pose;
}

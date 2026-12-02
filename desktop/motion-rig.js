import presets from '../config/action-presets.json' with { type: 'json' };
import { compileChannels, compileCurve, sampleChannels } from './motion-curves.js';
import { compileDance } from './dance-motion.js';

const inputs = ['elapsed', 'progress', 'strength', 'swing', 'release', 'standing', 'armRest', 'armForward',
  'breathing', 'rightBindDrop', 'leftBindDrop', 'thinking', 'sway', 'pulse', 'rightStep', 'leftStep',
  'rightLift', 'leftLift', 'danceYaw', 'gesture_lean', 'gesture_hand', 'gesture_oppositeHand',
  'gesture_tilt', 'gesture_pitch'];
const neutralSignals = Object.fromEntries(presets.signals.map(key => [key, 0]));
const sharedScope = new Set([...inputs, ...presets.signals]);
const emptyAnimation = {};
const compiled = new WeakMap();

function compileBody(body, scope) {
  const bones = Object.entries(body.bones ?? {}).map(([key, values]) =>
    [key, values.map(value => compileCurve(value, scope, 'body.bones.' + key))]);
  const yaw = body.yaw === undefined ? undefined : compileCurve(body.yaw, scope, 'body.yaw');
  return { bones, yaw };
}

const defaultBody = compileBody(presets.body, sharedScope);

export function compileAnimation(animation = emptyAnimation) {
  const existing = compiled.get(animation);
  if (existing) return existing;
  const signals = compileChannels(animation.signals, inputs, 'animation.signals');
  const scope = new Set([...sharedScope, ...signals.map(([key]) => key)]);
  const body = animation.body ? compileBody(animation.body, scope) : undefined;
  const overrides = new Map(body?.bones);
  const rotations = defaultBody.bones.map(([key, curves]) => [key, overrides.get(key) ?? curves]);
  for (const [key, curves] of overrides) {
    if (!rotations.some(([name]) => name === key)) rotations.push([key, curves]);
  }
  const yaw = body?.yaw ?? defaultBody.yaw;
  if (animation.dance) compileDance(animation.dance);
  const result = {
    sample(context, rotate) {
      const values = sampleChannels(signals, { ...neutralSignals, ...context });
      for (const [key, [x, y, z]] of rotations) rotate(key, x(values), y(values), z(values));
      return { yaw: yaw(values), laugh: values.laugh, chuckle: values.chuckle };
    },
  };
  compiled.set(animation, result);
  return result;
}

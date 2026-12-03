import { evaluateMotionExpression } from './motion-expression.js';
import { prepareWindowsMotion, mergeMotionParameters } from './windows-motion-schema.js';

const clamp = value => Math.max(0, Math.min(1, value));
const ease = value => { const t = clamp(value); return t ** 3 * (10 + t * (-15 + 6 * t)); };
const smooth = value => { const t = clamp(value); return t * t * (3 - 2 * t); };
const cache = new WeakMap();
const modelCache = new WeakMap();
export function windowsMotionForModel(parameters, modelName) {
  if (!Object.hasOwn(parameters.models, modelName)) return parameters;
  if (!modelCache.has(parameters)) modelCache.set(parameters, new Map());
  const models = modelCache.get(parameters);
  if (!models.has(modelName)) models.set(modelName, mergeMotionParameters({ ...parameters, models: {} }, parameters.models[modelName]));
  return models.get(modelName);
}
export function compiledWindowsMotion(parameters) {
  if (!cache.has(parameters)) cache.set(parameters, prepareWindowsMotion(parameters));
  return cache.get(parameters);
}

export function sampleWindowsSpeech(parameters, style, elapsed, duration, reducedMotion = false) {
  const speech = compiledWindowsMotion(parameters).speech;
  if (elapsed < 0 || elapsed >= duration) return { pitch: 0, tilt: 0, lean: 0, hand: 0, oppositeHand: 0 };
  const inputs = { ...(Object.hasOwn(speech.styles, style) ? speech.styles[style] : speech.styles.natural),
    pi: Math.PI, speechTime: elapsed, speechDuration: duration, reducedScale: reducedMotion ? speech.reducedScale : 1 };
  const value = tree => { const result = evaluateMotionExpression(tree, inputs); return Number.isFinite(result) ? result : 0; };
  for (const [key, expression] of speech.signals) inputs[key] = value(expression);
  return Object.fromEntries(Object.entries(speech.output).map(([key, expression]) => [key, value(expression)]));
}

export function sampleWindowsMotion(parameters, elapsed, duration, context = {}) {
  const profile = compiledWindowsMotion(parameters);
  const progress = duration ? clamp(elapsed / duration) : 0;
  const { fadeIn, fadeOut } = profile.envelope;
  const strength = duration ? smooth(elapsed / Math.min(fadeIn, duration / 3)) *
    smooth((duration - elapsed) / Math.min(fadeOut, duration / 3)) : 0;
  const inputs = { pi: Math.PI, time: progress * profile.seconds, now: 0, progress, strength,
    turnAngle: profile.feet?.turn ?? 0,
    armRig: 0, rightBindDrop: 0, leftBindDrop: 0, breathingEnabled: 1,
    gesturePitch: 0, gestureTilt: 0, gestureLean: 0, gestureHand: 0, gestureOppositeHand: 0, ...context };
  const value = expression => {
    const result = evaluateMotionExpression(expression, inputs);
    // A formula such as 1/time may become singular during playback. Keep the
    // renderer finite even after accepting a syntactically valid expression.
    return Number.isFinite(result) ? result : 0;
  };
  for (const [name, expression] of profile.signals) inputs[name] = value(expression);
  const rotations = Object.fromEntries(Object.entries(profile.rotations).map(([joint, axes]) => [joint, axes.map(value)]));
  const offsets = {};
  for (const [joint, axes] of Object.entries(profile.offsets)) {
    offsets[joint] = axes.map(value);
    rotations[joint] ??= [0, 0, 0];
    offsets[joint].forEach((angle, axis) => rotations[joint][axis] += angle);
  }
  return { profile, inputs, strength, rotations, offsets, position: profile.position.map(value), yaw: value(profile.yaw) };
}

export function sampleWindowsFeet(parameters, progress, strength, strideScale = 1, stance = parameters.stance) {
  if (!parameters.enabled || !strength) return;
  const { beats, lift, stepPitch, turn } = parameters;
  const beat = Math.max(0, progress) * beats;
  const feet = { constraints: parameters };
  if (parameters.mode === 'turn') {
    const index = Math.min(beats - 1, Math.floor(beat)), t = Math.min(1, beat - index);
    const angle = count => turn * ease(count / (beats - 1));
    feet.heading = {};
    for (const [side, sign, parity] of [['right', -1, 0], ['left', 1, 1]]) {
      const moving = index % 2 === parity;
      const from = angle(Math.max(0, index - (moving ? 1 : 0))), to = moving ? angle(index + 1) : from;
      const heading = from + (to - from) * ease(t);
      const arc = moving ? Math.sin(Math.PI * t) ** 2 : 0;
      feet[side] = [sign * stance * (Math.cos(heading) - 1) * strength,
        arc * lift * strength, -sign * stance * Math.sin(heading) * strength, arc * stepPitch * strength];
      feet.heading[side] = heading;
    }
  } else {
    for (const side of ['right', 'left']) {
      const track = parameters.track[side], phase = beat % (track.length - 1);
      const index = Math.floor(phase), t = phase - index, start = track[index], end = track[index + 1];
      const arc = start.some((value, axis) => value !== end[axis]) ? Math.sin(Math.PI * t) ** 2 : 0;
      const scale = strength * strideScale * parameters.stride;
      const position = start.map((value, axis) => (value + (end[axis] - value) * ease(t)) * scale);
      position[1] += arc * lift * scale;
      feet[side] = [...position, arc * stepPitch * strength];
    }
  }
  const balance = Math.tanh((feet.right[1] - feet.left[1]) / parameters.balanceHeight);
  const leftLoad = .5 + parameters.balanceWeight * balance, rightLoad = 1 - leftLoad;
  feet.shift = feet.right[0] * rightLoad + feet.left[0] * leftLoad + parameters.weightShift * balance * strength;
  feet.advance = parameters.advance * (feet.right[2] * rightLoad + feet.left[2] * leftLoad);
  // Turn contacts rotate around the real model pivot in the Windows solver.
  // Do not translate the body using an assumed symmetric stance.
  if (parameters.mode === 'turn') feet.shift = feet.advance = 0;
  feet.sink = (parameters.sink + parameters.sinkPulse * Math.sin(beat * Math.PI) ** 2 +
    parameters.bounce * Math.sin(beat * Math.PI / 2) ** 2) * strength;
  return feet;
}

import { applyFootBalance, sampleSteps, sampleTurn } from './dance-steps.js';
import { evaluateMotionExpression } from './motion-expression.js';
import { prepareWindowsMotion, mergeMotionParameters } from './windows-motion-schema.js';

const clamp = value => Math.max(0, Math.min(1, value));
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
function compiledWindowsMotion(parameters) {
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
  for (const [joint, axes] of Object.entries(profile.offsets)) {
    const base = rotations[joint] ?? [0, 0, 0];
    rotations[joint] = axes.map((expression, axis) => base[axis] + value(expression));
  }
  return { profile, inputs, strength, rotations, position: profile.position.map(value), yaw: value(profile.yaw) };
}

export function sampleWindowsFeet(parameters, progress, strength, strideScale = 1, stance = parameters.stance) {
  if (!parameters.enabled || !strength) return;
  const beat = Math.max(0, progress) * parameters.beats;
  const feet = parameters.mode === 'turn'
    ? sampleTurn(parameters, beat, stance, strength)
    : sampleSteps(parameters, beat, strength * strideScale * parameters.stride, strength);
  feet.constraints = parameters;
  applyFootBalance(feet, beat, strength, parameters);
  // Turn contacts rotate around the real model pivot in the Windows solver.
  // Do not translate the body using an assumed symmetric stance.
  if (parameters.mode === 'turn') feet.shift = feet.advance = 0;
  return feet;
}

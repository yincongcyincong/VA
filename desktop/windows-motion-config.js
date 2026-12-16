import { readFileSync } from 'node:fs';
import presets from '../config/action-presets.json' with { type: 'json' };
import { modelActionOverrides } from './model-action-presets.js';
import { mergeMotionParameters, prepareWindowsMotion } from './windows-motion-schema.js';

const template = JSON.parse(readFileSync(new URL('../config/windows-motion.json', import.meta.url), 'utf8'));

// Resolve built-in choreography before applying model and user overrides.
for (const [id, motion] of Object.entries(template.motions)) {
  const ground = presets.actions[id]?.animation?.dance?.ground;
  if (!ground) continue;
  const { beats = 16, lift, bounce = 0, spin, turns = 1, pitch = .10, track } = ground;
  motion.feet = {
    ...template.danceFeet, beats, lift, bounce,
    ...(spin ? { mode: 'turn', turn: 2 * Math.PI * turns, stepPitch: pitch } : { mode: 'steps', track }),
    ...motion.feet,
  };
}

export function windowsMotionParameters(motion, patch) {
  const preset = template.motions[motion];
  const overrides = modelActionOverrides.get(motion);
  const motionPreset = overrides ? {
    ...preset,
    models: overrides.windows,
    ...(Object.keys(overrides.windowsStrides).length && {
      feet: { ...preset.feet, modelStride: overrides.windowsStrides },
    }),
  } : preset;
  const defaults = mergeMotionParameters(template.base, motionPreset);
  const result = patch === undefined || patch === null ? defaults : mergeMotionParameters(defaults, patch);
  prepareWindowsMotion(result, 'parameters');
  return result;
}

export function patchWindowsActions(current, changes) {
  return Object.fromEntries(Object.entries(changes ?? {}).map(([id, entry]) => [id,
    entry && Object.hasOwn(entry, 'parameters') ? { ...entry,
      parameters: mergeMotionParameters(current[id]?.parameters ?? {}, entry.parameters) } : entry]));
}

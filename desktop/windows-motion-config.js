import { readFileSync } from 'node:fs';
import { mergeMotionParameters, prepareWindowsMotion } from './windows-motion-schema.js';

const template = JSON.parse(readFileSync(new URL('../config/windows-motion.json', import.meta.url), 'utf8'));

export function windowsMotionParameters(motion, patch) {
  const defaults = mergeMotionParameters(template.base, template.motions[motion]);
  const result = patch === undefined || patch === null ? defaults : mergeMotionParameters(defaults, patch);
  prepareWindowsMotion(result, 'parameters');
  return result;
}

export function patchWindowsActions(current, changes) {
  return Object.fromEntries(Object.entries(changes ?? {}).map(([id, entry]) => [id,
    entry && Object.hasOwn(entry, 'parameters') ? { ...entry,
      parameters: mergeMotionParameters(current[id]?.parameters ?? {}, entry.parameters) } : entry]));
}

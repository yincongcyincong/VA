import { actions } from './actions.js';
import { danceMotion } from './dance-motion.js';
import { applyFootBalance, sampleSteps, sampleTurn, stepEase } from './dance-steps.js';

const ease = t => stepEase(t, t * t * t);
const clamp = x => Math.max(0, Math.min(1, x));

export function groundedDanceMotion(action, elapsed, strength, strideScale = 1, stance = .11, preset = actions[action]?.animation, duration = actions[action]?.seconds) {
  const pose = danceMotion(action, elapsed, strength, strideScale, stance, preset);
  const routine = preset?.dance?.ground;
  if (!strength || !routine) return pose;
  const { beats = 16, turns = 1, pitch = .10 } = routine;
  const turn = Math.PI * 2 * turns;
  const beat = Math.max(0, elapsed) / duration * beats;
  const scale = strength * strideScale;
  const feet = routine.spin
    ? sampleTurn({ beats, turn, lift: routine.lift ?? .09, stepPitch: pitch },
      clamp(elapsed / duration) * beats, stance, strength, ease)
    : sampleSteps({ track: routine.track, lift: routine.lift, stepPitch: .12 }, beat, scale, scale, ease);
  applyFootBalance(feet, beat, strength, routine);
  const yaw = routine.spin ? turn * ease(clamp(elapsed / duration))
    : Math.max(-.30, Math.min(.30, pose.yaw));
  // Pelvis movement now comes from support-foot loading, never free x/y drift.
  return { ...pose, x: 0, y: 0, yaw, feet };
}

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { Group, Vector3 } from 'three';
import { actions } from '../desktop/actions.js';
import { compilePerformance, performanceDefaults } from '../desktop/performance-config.js';
import { windowsMotionParameters, patchWindowsActions } from '../desktop/windows-motion-config.js';
import { mergeMotionParameters } from '../desktop/windows-motion-schema.js';
import { sampleWindowsMotion, sampleWindowsFeet, sampleWindowsSpeech, windowsMotionForModel } from '../desktop/windows-motion.js';
import { createWindowsFootwork } from '../desktop/windows-dance-motion.js';
import { createWindowsHandGestures } from '../desktop/windows-hand-gestures.js';
import { createSpeechMotion } from '../desktop/speech-motion.js';
import { mergeConfigEntries } from '../lib/configuration.js';

test('all Windows actions have editable finite motion profiles, including idle and custom aliases', () => {
  for (const [id, definition] of Object.entries(actions)) {
    const parameters = windowsMotionParameters(id);
    for (const progress of [0, .13, .5, .83, 1]) {
      const sampled = sampleWindowsMotion(parameters, progress * definition.seconds, definition.seconds);
      assert.ok([...sampled.position, sampled.yaw, ...Object.values(sampled.rotations).flat()].every(Number.isFinite), id);
    }
  }
  if (process.platform !== 'win32') return;
  const before = structuredClone(performanceDefaults);
  const config = compilePerformance({ actions: {
    idle: { parameters: { rotations: { head: [0, 0, .1] } } },
    wave: { motion: 'dance-side' },
    'small-step': { label: '小步', motion: 'dance-side', seconds: 4, parameters: { feet: { lift: .025 } } },
  } });
  assert.equal(config.actions.idle.parameters.rotations.head[2], .1);
  assert.equal(config.actions.wave.parameters.feet.mode, 'steps');
  assert.equal(config.actions['small-step'].parameters.feet.lift, .025);
  assert.deepEqual(performanceDefaults, before, 'compilation must not mutate defaults');
});

test('nested CLI/MCP updates retain prior parameters and whole parameter reset restores defaults', () => {
  let current = { 'dance-side': { parameters: { feet: { lift: .02, stride: .6 }, hands: null } } };
  const update = { 'dance-side': { parameters: { feet: { maxKneeBend: 80 } } } };
  const snapshot = structuredClone(current);
  current = mergeConfigEntries(current, patchWindowsActions(current, update));
  assert.deepEqual(current['dance-side'].parameters.feet, { lift: .02, stride: .6, maxKneeBend: 80 });
  assert.equal(current['dance-side'].parameters.hands, null);
  assert.equal(snapshot['dance-side'].parameters.feet.maxKneeBend, undefined);
  assert.equal(windowsMotionParameters('dance-side', null).feet.lift, windowsMotionParameters('dance-side').feet.lift);
  assert.equal(windowsMotionParameters('dance-side', current['dance-side'].parameters).feet.lift, .02);
});

test('configured body curves, tempo, foot trajectories, turn angle and speech change playback', () => {
  const parameters = windowsMotionParameters('wave', { rotations: { head: ['sin(time * 2)', 0, 0] }, hands: null });
  const sample = sampleWindowsMotion(parameters, 1, parameters.seconds);
  assert.ok(Math.abs(sample.rotations.head[0] - Math.sin(2)) < 1e-10);
  const slower = sampleWindowsMotion(parameters, 1, parameters.seconds * 2);
  assert.ok(Math.abs(slower.rotations.head[0] - Math.sin(1)) < 1e-10);
  const original = windowsMotionParameters('dance-side');
  const smaller = windowsMotionParameters('dance-side', { feet: { stride: .5, lift: .03 } });
  const progress = .5 / original.feet.beats;
  const full = sampleWindowsFeet(original.feet, progress, 1);
  const small = sampleWindowsFeet(smaller.feet, progress, 1);
  assert.ok(Math.abs(small.right[0] / full.right[0] - .5) < 1e-10);
  assert.ok(small.right[1] < full.right[1]);
  const halfTurn = windowsMotionParameters('dance-spin', { feet: { turn: Math.PI } });
  assert.equal(sampleWindowsMotion(halfTurn, halfTurn.seconds, halfTurn.seconds).yaw, Math.PI);
  assert.equal(sampleWindowsFeet(halfTurn.feet, 1, 1).heading.right, Math.PI);
  const speech = windowsMotionParameters('talk-lively', { speech: { styles: { lively: { hand: 0 } } } });
  assert.equal(sampleWindowsSpeech(speech, 'lively', 1, 3).hand, 0);
  for (const style of ['natural', 'lively', 'thoughtful', 'dramatic']) {
    const actual = sampleWindowsSpeech(original, style, 1, 3);
    const expected = createSpeechMotion('你好', style, 3)(1);
    for (const [key, value] of Object.entries(actual)) assert.ok(Math.abs(value - expected[key]) < 1e-10, style + '.' + key);
  }
});

test('Windows parameter validation rejects bad fields, cycles, unsafe expressions and impossible constraints', () => {
  for (const patch of [
    { mystery: 1 }, { feet: { lift: -1 } }, { feet: { track: { right: [[0, 0, 0]] } } },
    { feet: { kneeDirection: [0, 0, 0] } }, { feet: { maxKneeBend: 180 } }, { feet: { reach: 1 } },
    { signals: { sway: 'sway + 1' } }, { signals: { sway: 'unknown' } },
    { signals: { sway: 'globalThis.process.exit()' } }, { signals: { sway: 'sin.constructor(1)' } },
    { rotations: { head: [0, NaN, 0] } }, { rotations: { nonexistent: [0, 0, 0] } },
    { envelope: { fadeIn: 0 } }, { transition: { seconds: 0 } },
    { hands: { kind: 'reach', frequency: 0, release: [0, .2], return: [.5, 0], arms: {} } },
    { hands: { kind: 'reach', frequency: 0, release: [0, .2], arms: { right: { wristWeight: 2 } } } },
    { models: { model: { feet: { kneeDirection: [0, 0, 0] } } } },
    { speech: { signals: { bad: 'missing' } } },
  ]) assert.throws(() => windowsMotionParameters('dance-side', patch));
  assert.throws(() => mergeMotionParameters({}, JSON.parse('{"__proto__":{"polluted":true}}')));
  assert.equal({}.polluted, undefined);
  const singular = windowsMotionParameters('nod', { rotations: { head: ['1 / time', 0, 0] } });
  assert.ok(Number.isFinite(sampleWindowsMotion(singular, 0, singular.seconds).rotations.head[0]));
});

test('configured knee direction and maximum bend affect the actual Windows solver', () => {
  const root = new Group(), hips = new Group(); hips.position.y = 1; root.add(hips);
  const rig = { hips };
  for (const [side, sign] of [['right', -1], ['left', 1]]) {
    const hip = new Group(), knee = new Group(), ankle = new Group();
    hips.add(hip); hip.add(knee); knee.add(ankle);
    hip.position.x = sign * .1; knee.position.y = -.5; ankle.position.y = -.5;
    rig[side + 'Leg'] = hip; rig[side + 'Knee'] = knee; rig[side + 'Foot'] = ankle;
  }
  const footwork = createWindowsFootwork(rig, root);
  const constraints = windowsMotionParameters('dance-side', { feet: { maxKneeBend: 65, kneeDirection: [0, 0, -1] } }).feet;
  root.position.y = -.6;
  footwork.apply({ right: [0, .2, 0, 0], left: [0, 0, 0, 0], constraints });
  for (const side of ['right', 'left']) {
    const hip = rig[side + 'Leg'].getWorldPosition(new Vector3());
    const knee = rig[side + 'Knee'].getWorldPosition(new Vector3());
    const ankle = rig[side + 'Foot'].getWorldPosition(new Vector3());
    const angle = knee.clone().sub(hip).angleTo(ankle.clone().sub(knee)) * 180 / Math.PI;
    assert.ok(angle <= 65 + 1e-8);
    assert.ok(knee.z < 0, 'knees must follow the configured backward direction');
  }
});

test('hand targets are driven by configuration and outfit overrides stay model specific', () => {
  const root = new Group(), rig = {};
  for (const [side, sign] of [['right', -1], ['left', 1]]) {
    const upper = new Group(), elbow = new Group(), hand = new Group();
    root.add(upper); upper.add(elbow); elbow.add(hand);
    upper.position.set(sign * .2, 1.3, 0); elbow.position.x = sign * .25; hand.position.x = sign * .22;
    rig[side + 'Arm'] = upper; rig[side + 'Elbow'] = elbow; rig[side + 'Wrist'] = hand;
  }
  const gestures = createWindowsHandGestures(rig, root, () => undefined);
  const config = windowsMotionParameters('wave', { hands: { frequency: 0, arms: { right: { target: [-.4, .1, .6], swing: [0, 0, 0] } } } });
  gestures.apply(config.hands, 1, 1, .5);
  const wrist = rig.rightWrist.getWorldPosition(new Vector3());
  assert.ok(Math.abs(wrist.y - (1.3 + .47 * .1)) < 1e-6);
  assert.ok(Math.abs(wrist.z - .47 * .6) < 1e-6);
  const base = windowsMotionParameters('idle');
  assert.equal(windowsMotionForModel(base, 'Gemini 娘').posture, null);
  for (const name of ['DeepSeek - Swimwear Hunyuan V3', 'DeepSeek - Pearl-Lace Hunyuan V3']) {
    const outfit = windowsMotionForModel(base, name);
    assert.equal(outfit.posture, null);
    assert.equal(outfit.wristTwist, .8);
  }
  assert.equal(windowsMotionForModel(base, 'DeepSeek — Pearl Lace'), base);
  assert.equal(windowsMotionForModel(base, 'DeepSeek - Rainbow Tide Reference V2 Windows'), base);
  assert.equal(base.posture, null);
  assert.equal(windowsMotionForModel(base, 'constructor'), base);
});

test('macOS keeps the original configuration and motion defaults', () => {
  const script = `
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    const { compilePerformance, performanceDefaults } = await import('./desktop/performance-config.js');
    const catalog = compilePerformance({});
    if (Object.values(catalog.actions).some(action => Object.hasOwn(action, 'parameters'))) throw Error('Windows parameters leaked');
    if (Object.values(performanceDefaults.actions).some(action => Object.hasOwn(action, 'parameters'))) throw Error('Windows defaults leaked');
    try { compilePerformance({ actions: { wave: { parameters: {} } } }); throw Error('accepted'); }
    catch (error) { if (error.message === 'accepted') throw error; }
    console.log(catalog.actions['dance-side'].motion);
  `;
  assert.equal(execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', windowsHide: true }).trim(), 'dance-side');
});

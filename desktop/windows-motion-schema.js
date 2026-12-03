import { parseMotionExpression } from './motion-expression.js';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (path, reason) => { throw new Error(path + '：' + reason); };
export const motionInputs = new Set(['pi', 'time', 'now', 'progress', 'strength', 'armRig', 'turnAngle',
  'rightBindDrop', 'leftBindDrop', 'breathingEnabled', 'gesturePitch', 'gestureTilt',
  'gestureLean', 'gestureHand', 'gestureOppositeHand']);
const joints = new Set(['hips', 'torso', 'chest', 'head', ...['right', 'left'].flatMap(side =>
  ['Arm', 'Elbow', 'Wrist', 'Leg', 'Knee', 'Foot'].map(part => side + part))]);

export function mergeMotionParameters(base, patch) {
  if (!object(patch)) return structuredClone(patch);
  const result = object(base) ? structuredClone(base) : {};
  for (const [key, value] of Object.entries(patch)) {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) fail(key, '不支持的字段');
    result[key] = object(value) ? mergeMotionParameters(result[key], value) : structuredClone(value);
  }
  return result;
}

export function prepareWindowsMotion(profile, path = 'parameters', modelOverride = false) {
  const fields = (value, allowed, at) => {
    if (!object(value) || Object.keys(value).some(key => !allowed.includes(key))) fail(at, '包含不支持的字段');
  };
  const number = (value, low, high, at) => {
    if (!Number.isFinite(value) || value < low || value > high) fail(at, `数值须在 ${low} 到 ${high} 之间`);
  };
  const vector = (value, size, low, high, at) => {
    if (!Array.isArray(value) || value.length !== size) fail(at, `需要 ${size} 项数组`);
    value.forEach((item, index) => number(item, low, high, at + '.' + index));
  };
  fields(profile, ['seconds', 'envelope', 'transition', 'signals', 'rotations', 'offsets', 'position', 'yaw',
    'feet', 'hands', 'relaxedArms', 'speechStyle', 'speech', 'models', 'wristTwist', 'posture'], path);
  number(profile.wristTwist, 0, 1, path + '.wristTwist');
  if (!object(profile.models) || Object.keys(profile.models).length > 64) fail(path + '.models', '模型覆盖表无效');
  if (modelOverride && Object.keys(profile.models).length) fail(path + '.models', '模型覆盖不能嵌套');
  for (const [name, patch] of Object.entries(profile.models)) {
    if (!name.trim() || name.length > 120 || !object(patch) || Object.hasOwn(patch, 'models')) fail(path + '.models.' + name, '模型覆盖无效');
    prepareWindowsMotion(mergeMotionParameters({ ...profile, models: {} }, patch), path + '.models.' + name, true);
  }
  if (profile.posture !== null) {
    const at = path + '.posture', posture = profile.posture;
    fields(posture, ['yaw', 'position', 'rotations', 'feet'], at);
    number(posture.yaw, -Math.PI * 4, Math.PI * 4, at + '.yaw');
    vector(posture.position, 3, -2, 2, at + '.position');
    if (!object(posture.rotations)) fail(at + '.rotations', '关节集合无效');
    for (const [joint, axes] of Object.entries(posture.rotations)) {
      if (!joints.has(joint)) fail(at + '.rotations.' + joint, '未知关节');
      vector(axes, 3, -Math.PI, Math.PI, at + '.rotations.' + joint);
    }
    fields(posture.feet, ['right', 'left', 'heading', 'constraints'], at + '.feet');
    for (const side of ['right', 'left']) vector(posture.feet[side], 4, -2, 2, at + '.feet.' + side);
    fields(posture.feet.heading, ['right', 'left'], at + '.feet.heading');
    for (const side of ['right', 'left']) number(posture.feet.heading[side], -Math.PI * 4, Math.PI * 4, at + '.feet.heading.' + side);
    const limits = posture.feet.constraints;
    fields(limits, ['kneeDirection', 'maxKneeBend', 'reach', 'footPitchLimit', 'footYawLimit'], at + '.feet.constraints');
    vector(limits.kneeDirection, 3, -1, 1, at + '.feet.constraints.kneeDirection');
    if (Math.hypot(...limits.kneeDirection) < .01) fail(at + '.feet.constraints.kneeDirection', '方向不能为零');
    number(limits.maxKneeBend, 1, 175, at + '.feet.constraints.maxKneeBend');
    number(limits.reach, .5, .9999, at + '.feet.constraints.reach');
    for (const key of ['footPitchLimit', 'footYawLimit']) number(limits[key], 0, 180, at + '.feet.constraints.' + key);
  }
  number(profile.seconds, 0, 30, path + '.seconds');
  fields(profile.envelope, ['fadeIn', 'fadeOut'], path + '.envelope');
  for (const key of ['fadeIn', 'fadeOut']) number(profile.envelope[key], .001, 10, path + '.envelope.' + key);
  fields(profile.transition, ['seconds', 'secondsPerRadian'], path + '.transition');
  number(profile.transition.seconds, .001, 10, path + '.transition.seconds');
  number(profile.transition.secondsPerRadian, 0, 10, path + '.transition.secondsPerRadian');
  if (profile.speechStyle !== undefined && !['natural', 'lively', 'thoughtful', 'dramatic'].includes(profile.speechStyle)) fail(path + '.speechStyle', '未知说话风格');
  if (!object(profile.signals) || Object.keys(profile.signals).length > 96) fail(path + '.signals', '最多 96 个信号');
  const names = new Set(motionInputs);
  for (const name of Object.keys(profile.signals)) {
    if (!/^[A-Za-z][A-Za-z0-9]{0,39}$/u.test(name) || names.has(name)) fail(path + '.signals.' + name, '信号名无效或与输入重名');
    names.add(name);
  }
  const parse = (value, at) => {
    try { return parseMotionExpression(value, names); }
    catch (error) { fail(at, error.message); }
  };
  const pending = new Map(Object.entries(profile.signals).map(([name, value]) => [name, parse(value, path + '.signals.' + name)]));
  const signals = [], done = new Set(motionInputs), visiting = new Set();
  const references = tree => typeof tree === 'string' ? [tree] : Array.isArray(tree) ? tree.slice(1).flatMap(references) : [];
  function visit(name) {
    if (done.has(name)) return;
    if (visiting.has(name)) fail(path + '.signals.' + name, '信号之间存在循环引用');
    visiting.add(name);
    for (const ref of references(pending.get(name))) visit(ref);
    visiting.delete(name); done.add(name); signals.push([name, pending.get(name)]);
  }
  for (const name of pending.keys()) visit(name);
  const expressions = (values, at) => {
    if (!Array.isArray(values) || values.length !== 3) fail(at, '需要 X、Y、Z 三项');
    return values.map((value, index) => parse(value, at + '.' + index));
  };
  const rotations = {} , offsets = {};
  for (const [key, output] of [['rotations', rotations], ['offsets', offsets]]) {
    if (!object(profile[key]) || Object.keys(profile[key]).length > joints.size) fail(path + '.' + key, '无效的关节集合');
    for (const [joint, values] of Object.entries(profile[key])) {
      if (!joints.has(joint)) fail(path + '.' + key + '.' + joint, '未知关节');
      output[joint] = expressions(values, path + '.' + key + '.' + joint);
    }
  }
  if (profile.relaxedArms !== null) {
    fields(profile.relaxedArms, ['angle'], path + '.relaxedArms');
    number(profile.relaxedArms.angle, 0, Math.PI, path + '.relaxedArms.angle');
  }
  const feet = profile.feet;
  if (feet !== null) {
    const at = path + '.feet';
    fields(feet, ['enabled', 'mode', 'beats', 'lift', 'stride', 'track', 'turn', 'stepPitch', 'balanceHeight',
      'balanceWeight', 'weightShift', 'advance', 'sink', 'sinkPulse', 'bounce', 'kneeDirection', 'maxKneeBend',
      'reach', 'footPitchLimit', 'footYawLimit', 'stance', 'modelStride'], at);
    if (typeof feet.enabled !== 'boolean' || !['turn', 'steps'].includes(feet.mode)) fail(at, '需要 enabled 和舞步模式');
    number(feet.beats, 1, 128, at + '.beats');
    number(feet.stance, .001, 1, at + '.stance');
    if (!object(feet.modelStride) || Object.keys(feet.modelStride).length > 64) fail(at + '.modelStride', '模型步幅表无效');
    for (const [name, scale] of Object.entries(feet.modelStride)) {
      if (name.length > 120) fail(at + '.modelStride', '模型名称过长');
      number(scale, 0, 2, at + '.modelStride.' + name);
    }
    if (feet.mode === 'turn' && (!Number.isInteger(feet.beats) || feet.beats < 2)) fail(at + '.beats', '转身拍数须为至少 2 的整数');
    for (const key of ['lift', 'stride', 'weightShift', 'advance', 'sink', 'sinkPulse', 'bounce']) number(feet[key], 0, 2, at + '.' + key);
    number(feet.balanceHeight, .001, 2, at + '.balanceHeight');
    number(feet.balanceWeight, 0, .5, at + '.balanceWeight');
    number(feet.turn, -Math.PI * 4, Math.PI * 4, at + '.turn');
    number(feet.stepPitch, -Math.PI, Math.PI, at + '.stepPitch');
    number(feet.maxKneeBend, 1, 175, at + '.maxKneeBend');
    number(feet.reach, .5, .9999, at + '.reach');
    for (const key of ['footPitchLimit', 'footYawLimit']) number(feet[key], 0, 180, at + '.' + key);
    vector(feet.kneeDirection, 3, -1, 1, at + '.kneeDirection');
    if (Math.hypot(...feet.kneeDirection) < .01) fail(at + '.kneeDirection', '方向不能为零');
    fields(feet.track, ['right', 'left'], at + '.track');
    for (const side of ['right', 'left']) {
      const track = feet.track[side];
      if (!Array.isArray(track) || track.length < 2 || track.length > 65) fail(at + '.track.' + side, '需要 2 到 65 个落脚点');
      track.forEach((point, index) => vector(point, 3, -2, 2, at + '.track.' + side + '.' + index));
      if (track.some(point => point[1] < 0)) fail(at + '.track.' + side, '落脚高度不能低于地面');
    }
  }
  const hands = profile.hands;
  if (hands !== null) {
    const at = path + '.hands';
    if (!object(hands) || !['dance', 'reach'].includes(hands.kind)) fail(at, '未知手部模式');
    if (hands.kind === 'dance') {
      fields(hands, ['kind', 'frequency', 'phase', 'forearmRoll', 'flex', 'bias'], at);
      for (const key of ['frequency', 'phase', 'forearmRoll', 'flex', 'bias']) number(hands[key], -30, 30, at + '.' + key);
    } else {
      fields(hands, ['kind', 'frequency', 'release', 'return', 'arms', 'gap', 'curl', 'curlStep'], at);
      number(hands.frequency, 0, 30, at + '.frequency');
      vector(hands.release, 2, 0, 1, at + '.release');
      if (hands.release[1] === 0) fail(at + '.release', '过渡长度不能为零');
      if (hands.return !== undefined) {
        vector(hands.return, 2, 0, 1, at + '.return');
        if (hands.return[1] === 0) fail(at + '.return', '过渡长度不能为零');
      }
      for (const key of ['gap', 'curl', 'curlStep']) if (hands[key] !== undefined) number(hands[key], 0, 2, at + '.' + key);
      fields(hands.arms, ['right', 'left'], at + '.arms');
      for (const [side, arm] of Object.entries(hands.arms)) {
        const armAt = at + '.arms.' + side;
        fields(arm, ['anchor', 'target', 'swing', 'elbow', 'fingers', 'fingerSwing', 'palm', 'endAnchor', 'endTarget', 'endFingers', 'endPalm', 'gap', 'wristWeight'], armAt);
        if (arm.wristWeight !== undefined) number(arm.wristWeight, 0, 1, armAt + '.wristWeight');
        for (const key of ['anchor', 'endAnchor']) if ((key === 'anchor' || arm[key] !== undefined) && !['shoulder', 'head', 'center'].includes(arm[key])) fail(armAt + '.' + key, '未知锚点');
        for (const key of ['target', 'elbow', 'fingers', 'palm', 'swing', 'fingerSwing', 'endTarget', 'endFingers', 'endPalm']) {
          if (['target', 'elbow', 'fingers', 'palm'].includes(key) || arm[key] !== undefined) vector(arm[key], 3, -2, 2, armAt + '.' + key);
        }
        for (const key of ['elbow', 'fingers', 'palm', 'endFingers', 'endPalm']) {
          if (arm[key] && Math.hypot(...arm[key]) < .001) fail(armAt + '.' + key, '方向不能为零');
        }
        if (arm.gap !== undefined) number(arm.gap, -2, 2, armAt + '.gap');
        if (arm.endAnchor && (!arm.endTarget || !arm.endFingers || !arm.endPalm)) fail(armAt, '终点参数不完整');
      }
    }
  }
  const speech = profile.speech;
  fields(speech, ['styles', 'signals', 'output', 'reducedScale'], path + '.speech');
  number(speech.reducedScale, 0, 1, path + '.speech.reducedScale');
  fields(speech.styles, ['natural', 'lively', 'thoughtful', 'dramatic'], path + '.speech.styles');
  const speechNames = new Set(['pi', 'speechTime', 'speechDuration', 'reducedScale']);
  for (const style of ['natural', 'lively', 'thoughtful', 'dramatic']) {
    const preset = speech.styles[style];
    fields(preset, ['tempo', 'nod', 'tilt', 'lean', 'hand', 'tiltBias', 'tiltAmplitude', 'tiltFrequency', 'oppositeWeight'], path + '.speech.styles.' + style);
    for (const key of ['tempo', 'nod', 'tilt', 'lean', 'hand', 'tiltBias', 'tiltAmplitude', 'tiltFrequency', 'oppositeWeight']) {
      number(preset[key], -10, 10, path + '.speech.styles.' + style + '.' + key);
      speechNames.add(key);
    }
  }
  // Speech signals are ordered; forward references are rejected here.
  if (!object(speech.signals) || Object.keys(speech.signals).length > 32) fail(path + '.speech.signals', '说话信号表无效');
  const speechSignals = [];
  for (const [key, expression] of Object.entries(speech.signals)) {
    if (!/^[A-Za-z][A-Za-z0-9]{0,39}$/u.test(key) || speechNames.has(key)) fail(path + '.speech.signals.' + key, '信号名称无效');
    try { speechSignals.push([key, parseMotionExpression(expression, speechNames)]); }
    catch (error) { fail(path + '.speech.signals.' + key, error.message); }
    speechNames.add(key);
  }
  fields(speech.output, ['pitch', 'tilt', 'lean', 'hand', 'oppositeHand'], path + '.speech.output');
  const speechOutput = {};
  for (const key of ['pitch', 'tilt', 'lean', 'hand', 'oppositeHand']) {
    try { speechOutput[key] = parseMotionExpression(speech.output[key], speechNames); }
    catch (error) { fail(path + '.speech.output.' + key, error.message); }
  }
  return { ...profile, signals, rotations, offsets, speech: { ...speech, signals: speechSignals, output: speechOutput },
    position: expressions(profile.position, path + '.position'), yaw: parse(profile.yaw, path + '.yaw') };
}

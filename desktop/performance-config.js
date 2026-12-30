import { actionCategories, actions, expressions, facePresets, performanceId, staticTimeline } from './actions.js';
import { mergeAnimation, validateAnimation } from './motion-config.js';

const windowsMotion = process.platform === 'win32' ? await import('./windows-motion-config.js') : undefined;

const own = Object.hasOwn;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isName = value => typeof value === 'string' && value.trim() && value.length <= 120 && !/[\r\n\0]/u.test(value);
const invalid = (field, message) => { throw new Error(field + ' ' + message); };
const tuningFields = ['armBase', 'wristRoll', 'timeline', 'animation', 'dialogue'];

export const performanceDefaults = {
  actions: windowsMotion ? Object.fromEntries(Object.entries(actions).map(([id, action]) => [id, { ...action }])) : actions,
  expressions: Object.fromEntries(Object.entries(expressions).map(([id, label]) => [id, { label, ...facePresets[id] }])),
};
if (windowsMotion) {
  for (const [id, action] of Object.entries(performanceDefaults.actions)) {
    action.parameters = windowsMotion.windowsMotionParameters(id);
    action.seconds = action.parameters.seconds;
  }
}

function fields(value, allowed, field) {
  if (!isObject(value) || Object.keys(value).some(key => !allowed.includes(key))) invalid(field, '需要填写支持的配置字段。');
}

function entries(map, field, validKey, limit) {
  if (!isObject(map)) invalid(field, '应为一个 JSON 对象。');
  const result = Object.entries(map);
  if (result.length > limit || result.some(([key]) => !validKey(key))) invalid(field, '条目过多或名称格式有误。');
  return result;
}

function weights(map, field) {
  return Object.fromEntries(entries(map, field, isName, 32).map(([name, value]) => {
    if (!Number.isFinite(value) || value < 0 || value > 1) invalid(field + '.' + name, '权重必须在 0 到 1 之间。');
    return [name, value];
  }));
}

function mergeModels(base = {}, patch = {}) {
  return { ...base, ...Object.fromEntries(Object.entries(patch).map(([key, value]) =>
    [key, isObject(value) ? mergeTuning(own(base, key) ? base[key] : undefined, value) : value])) };
}

function mergeTuning(base, patch) {
  const result = { ...base, ...patch };
  if (own(patch, 'animation')) result.animation = mergeAnimation(base?.animation, patch.animation);
  return result;
}

export function mergePerformanceActions(current = {}, patch = {}) {
  const result = new Map(Object.entries(current));
  for (const [id, value] of Object.entries(patch)) {
    if (value === null) result.delete(id);
    else {
      const prior = result.get(id);
      const base = own(value, 'motion') && value.motion !== (prior?.motion ?? actions[id]?.motion) ?
        { ...prior, animation: undefined } : prior;
      result.set(id, { ...mergeTuning(base, value),
        ...(isObject(value.models) && { models: mergeModels(prior?.models ?? undefined, value.models) }) });
    }
  }
  return Object.fromEntries(result);
}

function validateTuning(value, field) {
  if (value.dialogue != null && (!Array.isArray(value.dialogue) || value.dialogue.length > 12 ||
      value.dialogue.some(line => typeof line !== 'string' || !line.trim() || line.length > 300))) {
    invalid(field + '.dialogue', '最多可填写 12 条台词，每条 1–300 字。');
  }
  if (own(value, 'armBase') && !['motion', 'idle'].includes(value.armBase)) invalid(field + '.armBase', '请选择 motion 或 idle。');
  if (own(value, 'wristRoll') && (!Number.isFinite(value.wristRoll) || value.wristRoll < 0 || value.wristRoll > 1)) {
    invalid(field + '.wristRoll', '请填写 0 到 1 之间的数值。');
  }
  if (!own(value, 'timeline') || value.timeline === null) return;
  const timeline = value.timeline;
  const path = field + '.timeline';
  fields(timeline, ['fadeIn', 'fadeOut', 'keyframes'], path);
  for (const key of ['fadeIn', 'fadeOut']) {
    if (own(timeline, key) && (!Number.isFinite(timeline[key]) || timeline[key] < 0 || timeline[key] > 30)) {
      invalid(path + '.' + key, '请填写 0 到 30 秒。');
    }
  }
  if (!Array.isArray(timeline.keyframes) || !timeline.keyframes.length || timeline.keyframes.length > 120) {
    invalid(path + '.keyframes', '请填写 1 到 120 个关键帧。');
  }
  let previous = -1;
  const tracks = new Set();
  for (const [i, frame] of timeline.keyframes.entries()) {
    const framePath = path + '.keyframes.' + i;
    fields(frame, ['at', 'bones', 'root'], framePath);
    if (!Number.isFinite(frame.at) || frame.at < 0 || frame.at > 1 || frame.at <= previous) {
      invalid(framePath + '.at', '请按时间递增填写 0 到 1 之间的进度。');
    }
    previous = frame.at;
    const bones = entries(frame.bones ?? {}, framePath + '.bones', isName, 64);
    if (!bones.length && !own(frame, 'root')) invalid(framePath, '请至少填写一个骨骼或根节点。');
    for (const [bone, angles] of bones) {
      tracks.add(bone);
      const euler = Array.isArray(angles) && angles.length === 3 &&
        angles.every(angle => Number.isFinite(angle) && Math.abs(angle) <= 180);
      const quaternion = Array.isArray(angles) && angles.length === 4 &&
        angles.every(angle => Number.isFinite(angle) && Math.abs(angle) <= 1) && Math.hypot(...angles) > 1e-6;
      if (!euler && !quaternion) invalid(framePath + '.bones.' + bone, '请填写三个角度或四个四元数分量。');
    }
    if (own(frame, 'root') && (!Array.isArray(frame.root) || frame.root.length !== 4 ||
        frame.root.some((part, axis) => !Number.isFinite(part) || Math.abs(part) > (axis === 3 ? 1080 : 10)))) {
      invalid(framePath + '.root', '请填写 X、Y、Z 位移和 Y 轴转角。');
    }
  }
  if (tracks.size > 64) invalid(path + '.keyframes', '一套关键帧最多控制 64 根骨骼。');
}

export function compilePerformance(config) {
  fields(config, ['actions', 'expressions'], '动作与表情配置');
  const faceEntries = entries(config.expressions ?? {}, 'expressions', id => performanceId.test(id), 96);
  const faces = Object.fromEntries(Object.entries(performanceDefaults.expressions));
  for (const [id, input] of faceEntries) {
    const field = 'expressions.' + id;
    fields(input, ['label', 'pmx', 'vrm', 'morphs'], field);
    const prior = own(faces, id) ? faces[id] : {};
    const face = { ...prior, ...input };
    if (!isName(face.label)) invalid(field + '.label', '请填写表情名称。');
    for (const platform of ['pmx', 'vrm', 'morphs']) {
      if (own(face, platform)) face[platform] = weights(face[platform], field + '.' + platform);
    }
    faces[id] = face;
  }

  const definitions = Object.fromEntries(Object.entries(performanceDefaults.actions).map(([id, action]) => [id, { ...action }]));
  for (const [id, input] of entries(config.actions ?? {}, 'actions', key => performanceId.test(key), 96)) {
    const field = 'actions.' + id;
    fields(input, ['label', 'category', 'seconds', 'motion', 'clip', 'bones', 'expression', 'models', ...tuningFields, ...(windowsMotion ? ['parameters'] : [])], field);
    const prior = own(definitions, id) ? definitions[id] : { motion: 'idle', expression: 'neutral', category: 'custom' };
    const motion = input.motion ?? prior.motion;
    const animation = Object.hasOwn(actions, motion) ? actions[motion].animation : undefined;
    const action = mergeTuning({ ...prior, animation }, input);
    if (!isName(action.label)) invalid(field + '.label', '请填写动作名称。');
    if (typeof action.category !== 'string' || !own(actionCategories, action.category)) {
      invalid(field + '.category', '请选择已定义的动作类别。');
    }
    if (!Number.isFinite(action.seconds) || ((id !== 'idle' || action.seconds !== 0) && action.seconds < .25) || action.seconds > 30) {
      invalid(field + '.seconds', '时长必须在 0.25 到 30 秒之间。');
    }
    if (typeof action.motion !== 'string' || !own(actions, action.motion)) invalid(field + '.motion', '请选择一个内置动作。');
    if (own(action, 'clip') && !isName(action.clip)) invalid(field + '.clip', '请填写模型内置动画的名称。');
    if (own(action, 'bones')) {
      action.bones = Object.fromEntries(entries(action.bones, field + '.bones', isName, 32).map(([bone, angles]) => {
        if (!Array.isArray(angles) || angles.length !== 3 ||
            angles.some(angle => !Number.isFinite(angle) || Math.abs(angle) > 180)) {
          invalid(field + '.bones.' + bone, '请填写 X、Y、Z 三个角度，每项介于 -180 到 180。');
        }
        return [bone, angles];
      }));
    }
    if (own(input, 'models') && input.models !== null) {
      entries(input.models, field + '.models', isName, 96);
      action.models = mergeModels(prior.models ?? undefined, input.models);
    }
    definitions[id] = action;
  }
  for (const [id, action] of Object.entries(definitions)) {
    if (windowsMotion) {
      action.parameters = windowsMotion.windowsMotionParameters(action.motion, config.actions?.[id]?.parameters);
    }
    if (typeof action.expression !== 'string' || !own(faces, action.expression)) {
      invalid('actions.' + id + '.expression', '指定的表情不存在。');
    }
    const field = 'actions.' + id;
    validateTuning(action, field);
    validateAnimation(action.animation, field + '.animation');
    const inherited = id === action.motion ? undefined : definitions[action.motion]?.models;
    if (action.models !== null && (inherited || action.models)) {
      const models = mergeModels(inherited ?? undefined, action.models);
      for (const [model, variant] of entries(models, field + '.models', isName, 96)) {
        if (variant === null) continue;
        fields(variant, tuningFields, field + '.models.' + model);
        validateTuning(variant, field + '.models.' + model);
        validateAnimation(mergeAnimation(action.animation, variant.animation), field + '.models.' + model + '.animation');
      }
      definitions[id] = { ...action, models };
    }
  }
  return { actions: definitions, faces };
}

export function resolvePerformanceAction(action, media) {
  const model = media?.modelKey;
  const variant = model && action.models && own(action.models, model) && action.models[model];
  const resolved = variant ? { ...mergeTuning(action, variant), ...(variant.dialogue === null && { dialogue: action.dialogue }) } : action;
  const timeline = staticTimeline(resolved, media?.mode);
  return timeline ? { ...resolved, timeline } : resolved;
}

export function actionDialogue(action, media, defaults = []) {
  const global = action.dialogue ?? defaults;
  const model = media?.modelKey;
  const override = model && own(action.models ?? {}, model) ? action.models[model]?.dialogue : undefined;
  return { global, current: override ?? global, custom: override != null, globalCustom: action.dialogue != null };
}

export function actionSupported(action, media) {
  if (!media) return false;
  action = resolvePerformanceAction(action, media);
  if (action.clip && !media.clips.includes(action.clip)) return false;
  const bones = [...Object.keys(action.bones ?? {}),
    ...(action.timeline?.keyframes.flatMap(frame => Object.keys(frame.bones ?? {})) ?? [])];
  if (bones.some(bone => !media.bones.includes(bone))) return false;
  if (action.clip || action.timeline || bones.length) return true;
  if (media.footwork === undefined) return media.motions.includes(action.motion);
  const animation = action.animation;
  return Boolean(animation && (animation.requires ?? []).every(bone => media.bones.includes(bone)) &&
    (!(animation.requiresFootwork || (media.groundedFootwork && animation.dance?.ground)) || media.footwork));
}

export function describePerformance(catalog, media) {
  return {
    categories: actionCategories,
    actions: Object.fromEntries(Object.entries(catalog.actions).map(([id, action]) => [
      id, { label: action.label, category: action.category, seconds: action.seconds, expression: action.expression,
        ...(id === 'dance' && action.category === 'dance' && { alternate: true }),
        ...(action.clip && { clip: action.clip }), supported: actionSupported(action, media) },
    ])),
    expressions: Object.fromEntries(Object.entries(catalog.faces).map(([id, face]) => [id, face.label])),
    supportedExpressions: Object.entries(catalog.faces).filter(([id, face]) => id === 'neutral' ||
      Object.keys(face[media?.mode === 'pmx' ? 'pmx' : media?.mode === 'vrm' ? 'vrm' : 'morphs'] ?? {})
        .some(name => media?.morphs.includes(name))).map(([id]) => id),
  };
}

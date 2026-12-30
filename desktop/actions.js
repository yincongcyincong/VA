import presets from '../config/action-presets.json' with { type: 'json' };
import { modelActionOverrides } from './model-action-presets.js';

export const actionCategories = {
  dance: '舞蹈', speech: '说话', greeting: '问候', emotion: '情绪',
  interaction: '互动', pose: '摆拍', idle: '待机', custom: '自定义',
};

export const actions = Object.fromEntries(Object.entries(presets.actions).map(([id, action]) => {
  const models = modelActionOverrides.get(id)?.shared;
  return [id, models && Object.keys(models).length ? { ...action, models } : action];
}));
export const danceActions = Object.keys(actions).filter(id => id !== 'dance' && actions[id].category === 'dance');
export const expressions = Object.fromEntries(Object.entries(presets.expressions).map(([id, { label }]) => [id, label]));
export const facePresets = Object.fromEntries(Object.entries(presets.expressions).map(([id, { label, ...face }]) => [id, face]));

export const performanceId = /^[a-z][a-z0-9-]{0,39}$/u;

export function staticTimeline(action, mode) {
  if (mode !== 'static' || action.clip || action.bones || action.timeline) return;
  return presets.staticTimelines[action.motion];
}

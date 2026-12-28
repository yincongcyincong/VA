import { readFile, rename, writeFile } from 'node:fs/promises';
import { z } from 'zod/v4';
import { ControlError } from '../lib/control.js';
import { defaultSpeakingStyle, speakingStyles } from './speech-motion.js';
import { defaultLanguage, defaultScreenInterval, isScreenInterval, languages, normalizeScreenInterval, screenIntervals, themeOptions, viewOptions } from './preferences.js';

export const minScale = 40;
export const maxScale = 110;
export const rolePromptLimit = 32_000;
export const defaultRoleBackground = '你是住在用户桌面上的{{name}}。你喜欢热闹和玩笑，语气俏皮又友好。用简短、口语化的中文说话，回应用户当下的请求。台词控制在一两句话，直接说出口，不写括号里的舞台说明。';
export const desktopDefaults = { language: defaultLanguage, theme: 'default', speakingStyle: defaultSpeakingStyle,
  scale: 68, view: 'full', clickThrough: false, screenWatch: false, screenInterval: defaultScreenInterval,
  teamEnabled: false, showAgentActivity: true, musicDance: false, windowPosition: undefined,
  quietInMeetings: true, quietWhileFocused: true, announceWaiting: true, mergeAnnouncements: true, outcomeFirst: true };

const desktopFields = {
  language: z.enum(languages),
  theme: z.enum(themeOptions.map(([theme]) => theme)),
  speakingStyle: z.enum(Object.keys(speakingStyles)),
  scale: z.number().int().min(minScale).max(maxScale),
  view: z.enum(viewOptions.map(([view]) => view)),
  teamEnabled: z.boolean(),
  showAgentActivity: z.boolean(),
  quietInMeetings: z.boolean(),
  quietWhileFocused: z.boolean(),
  announceWaiting: z.boolean(),
  mergeAnnouncements: z.boolean(),
  outcomeFirst: z.boolean(),
  clickThrough: z.boolean(),
  screenWatch: z.boolean(),
  screenInterval: z.number().int().refine(isScreenInterval),
  musicDance: z.boolean(),
  windowPosition: z.object({ x: z.int32(), y: z.int32() }).strict().nullable(),
};

export const desktopPatch = z.object(desktopFields).strict().partial();
export const isScale = value => desktopFields.scale.safeParse(value).success;

export function validateDesktopPatch(change, translate) {
  const result = desktopPatch.safeParse(change);
  if (result.success) return Object.fromEntries(Object.entries(result.data).filter(([, value]) => value !== undefined));
  const messages = {
    language: translate('界面语言无效。'),
    speakingStyle: '说话风格无效。',
    theme: '界面主题无效。',
    view: '视角可选 full 或 portrait。',
    scale: `缩放范围为 ${minScale}–${maxScale}%，请填写整数。`,
    screenInterval: '请选择 ' + screenIntervals.map(([, label]) => label).slice(0, -1).join('、')
      + ' 或 ' + screenIntervals.at(-1)[1] + '。',
  };
  const field = result.error.issues[0].path[0];
  throw new ControlError('INVALID_REQUEST', Object.hasOwn(messages, field) ? messages[field] : '无效的设置请求。');
}

export function isSettingsSection(value) {
  return ['avatar', 'models', 'performance', 'senses', 'voice', 'agent'].includes(value);
}

export function clampAvatarPosition({ x, y }, { width, height }, workArea) {
  return {
    x: Math.max(workArea.x, Math.min(x, workArea.x + workArea.width - width)),
    y: Math.max(workArea.y, Math.min(y, workArea.y + workArea.height - height)),
  };
}

export function restoreAvatarPosition(position, size, workArea) {
  const { x, y } = position;
  const { width, height } = size;
  const visibleWidth = Math.min(x + width, workArea.x + workArea.width) - Math.max(x, workArea.x);
  const visibleHeight = Math.min(y + height, workArea.y + workArea.height) - Math.max(y, workArea.y);
  if (visibleWidth >= Math.min(48, width) && visibleHeight >= Math.min(48, height)) return position;
  return clampAvatarPosition(position, size, workArea);
}

export async function readSettings(path) {
  try {
    const settings = JSON.parse(await readFile(path, 'utf8'));
    const restored = { ...desktopDefaults };
    for (const [key, fallback] of Object.entries(desktopDefaults)) {
      restored[key] = desktopFields[key].safeParse(settings?.[key]).data ?? fallback;
    }
    const { section, scroll, x, y } = settings?.settingsView ?? {};
    return {
      ...restored,
      modelPath: typeof settings?.modelPath === 'string' ? settings.modelPath : null,
      screenInterval: normalizeScreenInterval(settings?.screenInterval),
      screenSource: settings?.screenSource,
      windowPosition: Number.isSafeInteger(settings?.windowPosition?.x) && Number.isSafeInteger(settings?.windowPosition?.y)
        ? { x: settings.windowPosition.x, y: settings.windowPosition.y } : undefined,
      settingsView: isSettingsSection(section) ? {
        section,
        scroll: Number.isSafeInteger(scroll) && scroll >= 0 ? scroll : 0,
        ...(Number.isSafeInteger(x) && Number.isSafeInteger(y) && { x, y }),
      } : undefined,
      rolePrompt: typeof settings?.rolePrompt === 'string' && settings.rolePrompt.trim()
        ? settings.rolePrompt.trim() : undefined,
    };
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('VA settings:', error.message);
    return { ...desktopDefaults, modelPath: null };
  }
}

export function settingsWriter(path) {
  let last = Promise.resolve();
  return settings => {
    const data = JSON.stringify(settings, null, 2) + '\n';
    last = last.catch(() => {}).then(async () => {
      const temp = path + '.tmp';
      await writeFile(temp, data, { mode: 0o600 });
      await rename(temp, path);
    });
    return last;
  };
}

export async function readConfig(path, defaults, code, name) {
  try {
    const config = JSON.parse(await readFile(path, 'utf8'));
    if (code === 'PERFORMANCE_CONFIG' && config?.actions) {
      delete config.actions['idle-stretch'];
      for (const [id, action] of Object.entries(config.actions)) {
        if (action?.motion !== 'idle-stretch') continue;
        if (action.clip || action.bones || action.timeline) action.motion = 'idle';
        else delete config.actions[id];
      }
    }
    if (code === 'CHARACTER_CONFIG' && config?.dialogue) delete config.dialogue['idle-stretch'];
    return config;
  } catch (error) {
    if (error.code === 'ENOENT') {
      await writeFile(path, JSON.stringify(defaults, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
        .catch(writeError => { if (writeError.code !== 'EEXIST') throw writeError; });
      return await readConfig(path, defaults, code, name);
    }
    throw new ControlError(code, `无法读取 ${name}，请检查文件权限和 JSON 格式。`);
  }
}

export async function readCharacter(path, defaults) {
  return parseCharacter(await readConfig(path, defaults, 'CHARACTER_CONFIG', 'character.json'), defaults);
}

export function parseCharacter(config, defaults) {
  const { name, prompt, dialogue } = config ?? {};
  if (typeof name !== 'string' || !name.trim()) {
    throw new ControlError('CHARACTER_CONFIG', '角色配置需要填写 name。');
  }
  const displayName = name.trim() === 'Gemini 娘' ? 'Gemini' : name.trim();
  const previousNames = [defaults.name, '阿哈', '星神', 'Gemini', 'Gemini 娘'];
  const expand = (line, templates) => {
    const legacy = templates.find(template => previousNames.some(oldName =>
      template.replaceAll('{{name}}', () => oldName) === line));
    return (legacy ?? line).replaceAll('{{name}}', () => displayName);
  };
  const actions = new Set([...Object.keys(defaults.dialogue), ...Object.keys(dialogue ?? {})]);
  const lines = Object.fromEntries([...actions].map(action => {
    const templates = Object.hasOwn(defaults.dialogue, action) ? defaults.dialogue[action] : [];
    const override = dialogue?.[action];
    const valid = (Array.isArray(override) ? override : [override])
      .filter(line => typeof line === 'string' && line.trim() && line.length <= 300);
    return [action, (valid.length ? valid : templates).map(line => expand(line.trim(), templates))];
  }));
  const background = defaults.prompt ?? defaultRoleBackground;
  return { name: displayName, prompt: expand(typeof prompt === 'string' && prompt.trim() ? prompt.trim() : background,
    [background]), dialogue: lines };
}

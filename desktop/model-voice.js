import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { modelVoiceSettings } from '../lib/configuration.js';
import { referenceVoiceServices } from '../lib/reference-voice.js';

export function storedModelVoice(source) {
  if (source === null || source?.provider === 'volc') return null;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return;
  const { volc, ...voice } = source;
  const result = modelVoiceSettings.safeParse(voice);
  return result.success ? result.data : undefined;
}

export async function readModelVoiceProfile(modelPath) {
  const settingsPath = modelPath.slice(0, modelPath.length - extname(modelPath).length) + '.voice.json';
  const source = await readFile(settingsPath, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (source === undefined) return;
  const settings = storedModelVoice(JSON.parse(source));
  if (settings === null) return;
  if (!settings?.provider) throw new Error('模型音色配置需要指定有效的 provider。');
  const references = ['zipvoice', ...Object.keys(referenceVoiceServices)]
    .map(provider => settings[provider]).filter(reference => reference?.referenceAudio);
  if (references.length) {
    const folder = await realpath(dirname(modelPath));
    await Promise.all(references.map(async reference => {
      if (isAbsolute(reference.referenceAudio)) throw new Error('模型参考录音需要使用相对路径。');
      const audio = await realpath(resolve(folder, reference.referenceAudio));
      const location = relative(folder, audio);
      if (!location || isAbsolute(location) || location === '..' || location.startsWith('..' + sep)) {
        throw new Error('模型参考录音必须位于模型目录内。');
      }
      if (!(await stat(audio)).isFile()) throw new Error('模型参考录音需要指向文件。');
      reference.referenceAudio = audio;
    }));
  }
  return settings;
}

export function modelVoiceKey({ id, path }) {
  return id ? 'id:' + id : 'path:' + path;
}

export function modelVoiceOverride(config, key, profile) {
  return Object.hasOwn(config.modelVoices ?? {}, key) ? config.modelVoices[key] : profile;
}

export function mergeReferenceRecording(base, patch) {
  const recording = { ...base, ...patch };
  if (patch?.referenceAudio !== undefined && patch.referenceAudio !== base?.referenceAudio && patch.referenceText === undefined) {
    recording.referenceText = '';
  }
  return recording;
}

export function voiceForModel(config, key, profile) {
  const override = modelVoiceOverride(config, key, profile);
  if (!override) return config;
  return { ...config, ...override,
    zipvoice: mergeReferenceRecording(config.zipvoice, override.zipvoice),
    ...Object.fromEntries(Object.keys(referenceVoiceServices).map(provider =>
      [provider, mergeReferenceRecording(config[provider], override[provider])])) };
}

export function modelVoiceProfile(config, patch) {
  const { referenceAudio, referenceText } = mergeReferenceRecording(config.zipvoice, patch.zipvoice);
  return {
    provider: patch.provider ?? config.provider,
    systemVoice: patch.systemVoice ?? config.systemVoice,
    zipvoice: { referenceAudio: referenceAudio.trim(), referenceText: referenceText.trim() },
    ...Object.fromEntries(Object.keys(referenceVoiceServices).flatMap(provider => {
      if (!config[provider] && !patch[provider]) return [];
      const settings = mergeReferenceRecording(config[provider], patch[provider]);
      return [[provider, {
        referenceAudio: settings.referenceAudio?.trim() ?? '',
        referenceText: settings.referenceText?.trim() ?? '',
      }]];
    })),
  };
}

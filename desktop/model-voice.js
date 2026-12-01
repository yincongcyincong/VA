import { referenceVoiceServices } from '../lib/reference-voice.js';

export function modelVoiceKey({ id, path }) {
  return id ? 'id:' + id : 'path:' + path;
}

export function voiceForModel(config, key) {
  const override = config.modelVoices?.[key];
  if (!override) return config;
  return { ...config, ...override,
    volc: { ...config.volc, ...override.volc },
    zipvoice: { ...config.zipvoice, ...override.zipvoice },
    ...Object.fromEntries(Object.keys(referenceVoiceServices).map(provider =>
      [provider, { ...config[provider], ...override[provider] }])) };
}

export function modelVoiceProfile(config, patch) {
  const { speaker, resourceId } = { ...config.volc, ...patch.volc };
  const { referenceAudio, referenceText } = { ...config.zipvoice, ...patch.zipvoice };
  return {
    provider: patch.provider ?? config.provider,
    systemVoice: patch.systemVoice ?? config.systemVoice,
    volc: { speaker, resourceId },
    zipvoice: { referenceAudio: referenceAudio.trim(), referenceText: referenceText.trim() },
    ...Object.fromEntries(Object.keys(referenceVoiceServices).flatMap(provider => {
      if (!config[provider] && !patch[provider]) return [];
      const settings = { ...config[provider], ...patch[provider] };
      return [[provider, {
        referenceAudio: settings.referenceAudio?.trim() ?? '',
        referenceText: settings.referenceText?.trim() ?? '',
      }]];
    })),
  };
}

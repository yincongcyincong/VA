export function modelVoiceKey({ id, path }) {
  return id ? 'id:' + id : 'path:' + path;
}

export function voiceForModel(config, key) {
  const override = config.modelVoices?.[key];
  if (!override) return config;
  return { ...config, ...override,
    volc: { ...config.volc, ...override.volc },
    zipvoice: { ...config.zipvoice, ...override.zipvoice } };
}

export function modelVoiceProfile(config, patch) {
  const { speaker, resourceId } = { ...config.volc, ...patch.volc };
  const { referenceAudio, referenceText } = { ...config.zipvoice, ...patch.zipvoice };
  return {
    provider: patch.provider ?? config.provider,
    systemVoice: patch.systemVoice ?? config.systemVoice,
    volc: { speaker, resourceId },
    zipvoice: { referenceAudio: referenceAudio.trim(), referenceText: referenceText.trim() },
  };
}

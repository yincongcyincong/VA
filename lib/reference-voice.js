export const referenceVoiceServices = {
  'gpt-sovits': { label: 'GPT-SoVITS', endpoint: 'http://127.0.0.1:9880/tts' },
  cosyvoice2: { label: 'CosyVoice2', endpoint: 'http://127.0.0.1:50000/inference_zero_shot' },
};

export function validVoiceEndpoint(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

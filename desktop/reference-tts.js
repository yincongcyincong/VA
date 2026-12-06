import { openAsBlob } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { ControlError } from '../lib/control.js';
import { referenceVoiceServices, validVoiceEndpoint } from '../lib/reference-voice.js';
import { pcmToWav, scalePcm, waveDuration } from './speech.js';
import { voiceReference } from './zipvoice-tts.js';

const maxAudioBytes = 16 * 1024 * 1024;
const cosySampleRate = 24_000;
const referenceMime = { '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4' };

export async function prepareReferenceVoice(provider, settings) {
  const { label } = referenceVoiceServices[provider];
  const { endpoint } = settings;
  if (!validVoiceEndpoint(endpoint)) throw new ControlError('VOICE_CONFIG', `请填写 ${label} 的 HTTP 或 HTTPS 服务地址。`);
  const reference = await voiceReference(settings, message => new ControlError('VOICE_CONFIG', message), provider !== 'gpt-sovits');
  return { endpoint, reference: { ...reference, path: await realpath(reference.path) } };
}

async function requestBody(provider, text, reference, rate) {
  if (provider === 'gpt-sovits') {
    return {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text, text_lang: speechLanguage(text), ref_audio_path: reference.path, prompt_lang: speechLanguage(reference.text),
        prompt_text: reference.text, media_type: 'wav', streaming_mode: false, speed_factor: 1 + rate / 100,
      }),
    };
  }
  const body = new FormData();
  body.set('tts_text', text);
  body.set('prompt_text', reference.text);
  body.set('prompt_wav', await openAsBlob(reference.path, {
    type: referenceMime[extname(reference.path).toLowerCase()] ?? 'application/octet-stream',
  }), basename(reference.path));
  return { body };
}

function speechLanguage(text) {
  return /[A-Za-z]/u.test(text) && !/\p{Script=Han}/u.test(text) ? 'en' : 'zh';
}

async function readAudio(response) {
  const chunks = [];
  let size = 0;
  const type = response.headers.get('content-type');
  if (type && !/^(?:audio\/|application\/octet-stream\b)/iu.test(type)) {
    await response.body?.cancel();
    throw new Error('Invalid audio content type');
  }
  for await (const bytes of response.body) {
    size += bytes.byteLength;
    if (size > maxAudioBytes) throw new Error('Audio too large');
    chunks.push(bytes);
  }
  if (!size) throw new Error('Empty audio');
  return Buffer.concat(chunks, size);
}

export async function referenceSpeech(provider, text, { endpoint, reference }, signal, { rate = 0, volume = 0 } = {}) {
  const { label } = referenceVoiceServices[provider];
  const timeout = AbortSignal.timeout(45_000);
  try {
    signal.throwIfAborted();
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, timeout]),
      ...await requestBody(provider, text, reference, rate),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new ControlError('VOICE_SERVER', `${label} 返回 HTTP ${response.status}。请检查服务地址和参考录音。`);
    }
    let audio = await readAudio(response);
    if (provider === 'cosyvoice2') {
      if (audio.length % 2) throw new Error('Incomplete PCM');
      audio = pcmToWav([audio], audio.length, cosySampleRate);
    } else if (!waveDuration(audio)) {
      throw new Error('Invalid WAV');
    }
    if (volume) scalePcm(audio, 1 + volume / 100);
    return audio;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ControlError) throw error;
    throw new ControlError('VOICE_SERVER', timeout.aborted ? `${label} 合成超时。`
      : `无法从 ${label} 取得有效音频。请确认服务已启动，并检查参考录音和服务地址。`);
  }
}

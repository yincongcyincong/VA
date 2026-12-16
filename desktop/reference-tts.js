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

async function requestBody(provider, text, reference, rate, streaming) {
  if (provider === 'gpt-sovits') {
    return {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text, text_lang: speechLanguage(text), ref_audio_path: reference.path, prompt_lang: speechLanguage(reference.text),
        prompt_text: reference.text, media_type: 'wav', streaming_mode: streaming, speed_factor: 1 + rate / 100,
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

export function speechLanguage(text) {
  return /[A-Za-z]/u.test(text) && !/\p{Script=Han}/u.test(text) ? 'en' : 'zh';
}

// GPT-SoVITS API v2 sends one WAV header with an empty data chunk, then raw PCM.
// Other WAV layouts stay on the full-file decoder path.
function streamFormat(header) {
  if (header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 16) !== 'WAVEfmt ' ||
      header.readUInt32LE(16) !== 16 || header.readUInt16LE(20) !== 1 || header.readUInt16LE(22) !== 1 ||
      header.readUInt16LE(34) !== 16 || header.toString('ascii', 36, 40) !== 'data') return;
  const rate = header.readUInt32LE(24);
  if (rate < 8000 || rate > 96000) return;
  const size = header.readUInt32LE(40);
  if (size !== 0xffffffff && size % 2) throw new Error('Incomplete PCM');
  return { rate, size: size === 0xffffffff ? 0 : size };
}

async function readAudio(response, provider, volume, onPcm) {
  const type = response.headers.get('content-type');
  if (type && !/^(?:audio\/|application\/octet-stream\b)/iu.test(type)) {
    await response.body?.cancel();
    throw new Error('Invalid audio content type');
  }
  // A server returning a complete file in one packet gains nothing from
  // progressive playback. Keep its exact decoded duration for animation.
  const contentLength = Number(response.headers.get('content-length'));
  const cosy = provider === 'cosyvoice2';
  const chunks = [];
  let size = 0, sent = 0;
  let format = cosy ? { rate: cosySampleRate } : undefined;
  let pending = [], buffered = 0;
  for await (const bytes of response.body) {
    size += bytes.byteLength;
    if (size > maxAudioBytes) throw new Error('Audio too large');
    chunks.push(bytes);
    if (chunks.length === 1 && size === contentLength && cosy) onPcm = undefined;
    if (!onPcm || (format?.size && sent === format.size)) continue;
    pending.push(bytes);
    buffered += bytes.length;
    if (!format) {
      if (buffered < 44) continue;
      const header = Buffer.concat(pending, buffered);
      format = streamFormat(header);
      if (!format) { onPcm = undefined; continue; }
      if (format.size && format.size + 44 === size) { onPcm = undefined; continue; }
      pending = [header.subarray(44)];
      buffered -= 44;
    }
    // Buffer 200 ms before starting, then batch small network packets.
    if (buffered < format.rate * (sent ? .1 : .4)) continue;
    const count = Math.min(buffered & ~1, format.size ? format.size - sent : Infinity);
    if (!count) continue;
    const block = Buffer.concat(pending, buffered);
    emit(block.subarray(0, count));
    pending = [block.subarray(count)];
    buffered -= count;
    sent += count;
  }
  function emit(pcm) {
    if (!volume) return onPcm(pcm, format.rate);
    const wave = pcmToWav([pcm], pcm.length, format.rate);
    scalePcm(wave, 1 + volume / 100);
    onPcm(wave.subarray(44), format.rate);
  }
  const audio = Buffer.concat(chunks, size);
  if (cosy || (format && !format.size)) {
    const pcm = cosy ? audio : audio.subarray(44);
    if (!pcm.length || pcm.length % 2) throw new Error('Incomplete PCM');
    if (sent && buffered) emit(pcm.subarray(sent));
    return pcmToWav([pcm], pcm.length, format.rate);
  }
  if (!waveDuration(audio)) throw new Error('Invalid WAV');
  if (sent && sent < format.size) emit(audio.subarray(44 + sent, 44 + format.size));
  return audio;
}

export async function referenceSpeech(provider, text, { endpoint, reference }, signal, { rate = 0, volume = 0, onPcm } = {}) {
  const { label } = referenceVoiceServices[provider];
  const timeout = AbortSignal.timeout(45_000);
  try {
    signal.throwIfAborted();
    const request = async streaming => fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, timeout]),
      ...await requestBody(provider, text, reference, rate, streaming),
    });
    const streamWav = provider === 'gpt-sovits' && Boolean(onPcm);
    let response = await request(streamWav);
    if (streamWav && [400, 422].includes(response.status)) {
      await response.body?.cancel();
      response = await request(false);
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new ControlError('VOICE_SERVER', `${label} 返回 HTTP ${response.status}。请检查服务地址和参考录音。`);
    }
    const audio = await readAudio(response, provider, volume, onPcm);
    if (volume) scalePcm(audio, 1 + volume / 100);
    return audio;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ControlError) throw error;
    throw new ControlError('VOICE_SERVER', timeout.aborted ? `${label} 合成超时。`
      : `无法从 ${label} 取得有效音频。请确认服务已启动，并检查参考录音和服务地址。`);
  }
}

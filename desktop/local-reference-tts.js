import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { ControlError } from '../lib/control.js';
import { referenceVoiceServices } from '../lib/reference-voice.js';
import { speechLanguage } from './reference-tts.js';
import { pcmToWav, scalePcm } from './speech.js';

const failure = message => new ControlError('VOICE_SERVER', message);
const models = 'source/GPT_SoVITS/pretrained_models';
const requirements = {
  cosyvoice2: ['model/model.safetensors', 'hf', 'inference-overlay', 'vendor', 'pure-deps'],
  'gpt-sovits': [
    'source/GPT_SoVITS/TTS_infer_pack/TTS.py', 'source/GPT_SoVITS/text/G2PWModel',
    `${models}/chinese-hubert-base/pytorch_model.bin`, `${models}/chinese-roberta-wwm-ext-large/pytorch_model.bin`,
    `${models}/gsv-v2final-pretrained/s1bert25hz-5kh-longer-epoch=12-step=369668.ckpt`,
    `${models}/gsv-v2final-pretrained/s2G2333k.pth`,
  ],
};

function portFree(port) {
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const finish = free => { socket.destroy(); resolve(free); };
    socket.once('connect', () => finish(false));
    socket.once('error', error => finish(error.code === 'ECONNREFUSED'));
    socket.setTimeout(500, () => finish(false));
  });
}

export function createLocalReferenceVoice(provider, directory, script, { launch = spawn, probe = portFree } = {}) {
  const { label, endpoint: defaultEndpoint } = referenceVoiceServices[provider];
  const python = join(directory, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
  const rate = provider === 'cosyvoice2' ? 24000 : 32000;
  let worker, nextId = 0, revision = 0, release;
  let queue = Promise.resolve();

  async function available(endpoint) {
    if (endpoint !== defaultEndpoint ||
        !existsSync(python) || !requirements[provider].every(path => existsSync(join(directory, path)))) return false;
    return probe(Number(new URL(defaultEndpoint).port));
  }

  function start() {
    const child = launch(python, ['-I', '-B', '-u', script, directory], { stdio: ['pipe', 'pipe', 'ignore'] });
    const lines = createInterface({ input: child.stdout });
    const running = { child, close };
    function close(error = failure(`本机 ${label} 已停止。`)) {
      if (worker !== running) return;
      worker = undefined;
      lines.close();
      child.kill();
      running.active?.reject(error);
    }
    const failed = () => close(failure(`本机 ${label} 启动失败或意外退出，请检查运行环境和模型。`));
    child.on('error', failed);
    child.stdin.on('error', failed);
    child.on('close', failed);
    lines.on('line', line => {
      try {
        const frame = JSON.parse(line);
        if (frame.ready) return;
        if (frame.id === running.active?.id) running.active.receive(frame);
      } catch { close(failure(`本机 ${label} 返回了无效音频。`)); }
    });
    return running;
  }

  function request(reference, text, signal, { rate: speedOffset = 0, volume, onPcm } = {}) {
    const version = revision;
    const result = queue.then(async () => {
      if (revision !== version) throw failure(`本机 ${label} 已停止。`);
      signal?.throwIfAborted();
      clearTimeout(release);
      const current = worker ??= start();
      const id = ++nextId;
      const chunks = [];
      let size = 0, sent = 0;
      const expected = Math.max(2, Array.from(text ?? '').length * .24);
      const abort = () => current.close(signal.reason);
      const timeout = setTimeout(() => current.close(failure(`本机 ${label} 合成超时。`)), 60000);
      signal?.addEventListener('abort', abort, { once: true });
      try {
        return await new Promise((resolve, reject) => {
          current.active = { id, reject, receive(frame) {
            if (frame.error) return reject(failure(`本机 ${label} 合成失败，请检查参考录音和原文。`));
            if (frame.done) {
              if (text === undefined) return resolve();
              if (!size) return reject(failure(`本机 ${label} 没有返回音频。`));
              return resolve(pcmToWav(chunks, size, rate));
            }
            const pcm = Buffer.from(frame.pcm, 'base64');
            size += pcm.length;
            if (!pcm.length || pcm.length % 2 || size > 16 * 1024 * 1024) throw new Error('Invalid PCM');
            if (volume) {
              const wave = pcmToWav([pcm], pcm.length, rate);
              scalePcm(wave, 1 + volume / 100);
              wave.copy(pcm, 0, 44);
            }
            chunks.push(pcm);
            // Keep extra audio in reserve when inference is slower than playback.
            const seconds = size / (2 * rate);
            const speed = seconds / Math.max(.001, frame.elapsed);
            const reserve = provider === 'gpt-sovits'
              ? (speed >= 1.15 ? 0 : expected)
              : Math.max(2, (1 - speed * .85) * expected + .4);
            if (onPcm && (sent || seconds >= reserve)) {
              while (!signal?.aborted && sent < chunks.length) onPcm(chunks[sent++], rate);
            }
          } };
          const payload = { id, reference, text, stream: Boolean(onPcm) };
          if (provider === 'gpt-sovits') {
            payload.speed = 1 + speedOffset / 100;
            payload.promptLang = speechLanguage(reference.text);
            if (text) payload.textLang = speechLanguage(text);
          }
          current.child.stdin.write(JSON.stringify(payload) + '\n');
        });
      } finally {
        current.active = undefined;
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
        if (worker === current) {
          release = setTimeout(() => current.close(), 5 * 60_000);
          release.unref();
        }
      }
    });
    queue = result.catch(() => {});
    return result;
  }

  return {
    available,
    warm: reference => request(reference),
    speak: (text, reference, signal, options) => request(reference, text, signal, options),
    stop() { revision++; clearTimeout(release); worker?.close(); },
  };
}

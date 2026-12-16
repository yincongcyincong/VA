// Offline synthesis only. Do not pass reference audio to an HTTP endpoint.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir, loadavg } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createLocalReferenceVoice } from '../desktop/local-reference-tts.js';
import { createZipVoice, voiceReference } from '../desktop/zipvoice-tts.js';
import { prepareReferenceVoice } from '../desktop/reference-tts.js';
import { speechSegments, waveDuration } from '../desktop/speech.js';

const home = join(process.platform === 'win32' ? process.env.APPDATA : join(homedir(), 'Library/Application Support'), 'VA Desktop');
const native = fileURLToPath(new URL('../native/', import.meta.url));
const config = JSON.parse(await readFile(join(home, 'voice.json'), 'utf8'));
const lines = ['你好，欢迎回来。', '今天的天气很不错，我们一起去公园走走吧。'];
const providers = ['zipvoice', 'gpt-sovits', 'cosyvoice2'];
const selected = process.argv.slice(2);
const elapsed = start => Math.round(performance.now() - start);
const log = data => console.log(JSON.stringify(data));

async function benchmark(provider) {
  assert(providers.includes(provider));
  const script = join(native, provider + '-tts.py');
  const zip = provider === 'zipvoice';
  const runtime = zip ? createZipVoice(script)
    : createLocalReferenceVoice(provider, join(home, provider + '-runtime'), script);
  const settings = config[provider];
  const ref = zip ? await voiceReference(settings) : (await prepareReferenceVoice(provider, settings)).reference;
  if (!zip) assert(await runtime.available(settings.endpoint), 'Local runtime not available');
  const warm = () => zip ? runtime.warm(settings, ref) : runtime.warm(ref);
  try {
    const start = performance.now();
    await warm();
    const warmMs = elapsed(start);
    const cached = performance.now();
    await warm();
    log({ provider, warmMs, repeatWarmMs: elapsed(cached), load: loadavg()[0] });
    // Include the first post-warm synthesis separately. Keep only one model in RAM at a time.
    for (let round = 0; round <= 5; round++) {
      for (const line of round === 0 ? lines.slice(0, 1) : round % 2 ? lines : [...lines].reverse()) {
        const segments = speechSegments(line, line, provider);
        const start = performance.now();
        let firstMs, duration = 0, blocks = 0;
        for (const [index, { spokenText }] of segments.entries()) {
          const chunks = [];
          const options = { rate: 0, volume: 0 };
          if (!index) options.onPcm = pcm => {
            firstMs ??= elapsed(start);
            chunks.push(pcm);
            blocks++;
          };
          const signal = AbortSignal.timeout(60000);
          const audio = zip ? await runtime.speak(spokenText, settings, ref, signal, options)
            : await runtime.speak(spokenText, ref, signal, options);
          firstMs ??= elapsed(start);
          assert(waveDuration(audio) > 0 && audio.subarray(44).some(byte => byte !== 0));
          if (chunks.length) assert(Buffer.concat(chunks).equals(audio.subarray(44)));
          duration += waveDuration(audio);
        }
        log({ provider, round, chars: line.length, firstMs, completeMs: elapsed(start),
          audioMs: Math.round(duration * 1000), segments: segments.length, blocks });
      }
    }
  } finally {
    runtime.stop();
  }
}

for (const provider of selected.length ? selected : providers) {
  try { await benchmark(provider); }
  catch (error) {
    log({ provider, failure: error.code ?? error.name });
    process.exitCode = 1;
  }
}

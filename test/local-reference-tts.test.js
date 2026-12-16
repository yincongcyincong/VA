import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createLocalReferenceVoice } from '../desktop/local-reference-tts.js';
import { referenceVoiceServices } from '../lib/reference-voice.js';

const { endpoint } = referenceVoiceServices.cosyvoice2;
const reference = { path: 'voice.wav', text: '原文' };

function runtime(t, provider = 'cosyvoice2') {
  const dir = mkdtempSync(join(tmpdir(), 'va-cosy-'));
  const script = join(dir, 'worker.cjs');
  const state = { starts: 0, free: true };
  const voice = createLocalReferenceVoice(provider, dir, script, {
    probe: async port => { state.port = port; return state.free; },
    launch(python, args, options) {
      assert.equal(python, join(dir, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python'));
      assert.deepEqual(args, ['-I', '-B', '-u', script, dir]);
      state.starts++;
      return spawn(process.execPath, [script], options);
    },
  });
  t.after(() => {
    voice.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  writeFileSync(script, `
    const reply = frame => console.log(JSON.stringify(frame));
    reply({ ready: true });
    let warm = false;
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const { id, text, reference, speed, stream } = JSON.parse(line);
      if (text === 'exit') process.exit(1);
      if (!text) warm = reference.text === '原文';
      else {
        if (text === 'speed' && (!stream || speed !== 1.1 || !warm)) return reply({ id, error: 'settings' });
        if (text === 'warm' && !warm) return reply({ id, error: 'cold' });
        const pcm = Buffer.alloc(96000);
        pcm.writeInt16LE(1000);
        reply({ id, pcm: pcm.toString('base64'), elapsed: text === 'slow inference' ? 5 : .5 });
        reply({ id, pcm: 'AAA=', elapsed: text === 'slow inference' ? 6 : .6 });
      }
      reply({ id, done: true });
    });
  `);
  return { voice, state, dir, install() {
    for (const name of ['.venv/bin', '.venv/Scripts', 'model', 'hf', 'inference-overlay', 'pure-deps', 'vendor']) {
      mkdirSync(join(dir, name), { recursive: true });
    }
    for (const file of [process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python', 'model/model.safetensors']) writeFileSync(join(dir, file), '');
  } };
}

test('CosyVoice2 leaves custom endpoints, existing services and missing runtimes on HTTP', async t => {
  const { voice, state, install } = runtime(t);
  assert.equal(await voice.available(endpoint), false);
  install();
  assert.equal(await voice.available(endpoint + '?custom'), false);
  assert.equal(await voice.available(endpoint), true);
  state.free = false;
  assert.equal(await voice.available(endpoint), false);
  assert.equal(state.starts, 0);
});

test('CosyVoice2 serializes warmup and synthesis, caching the exact streamed PCM', async t => {
  const { voice, state } = runtime(t);
  const chunks = [];
  const [, audio] = await Promise.all([
    voice.warm(reference),
    voice.speak('warm', reference, undefined, {
      volume: -50,
      onPcm(pcm, rate) { chunks.push([pcm, rate]); },
    }),
  ]);
  assert.equal(state.starts, 1);
  assert.deepEqual(chunks.map(([, rate]) => rate), [24000, 24000]);
  assert.equal(audio.readInt16LE(44), 500);
  assert.deepEqual(Buffer.concat(chunks.map(([pcm]) => pcm)), audio.subarray(44));
});

test('CosyVoice2 recovers after interruption and worker exit, stop discards queued work', async t => {
  const { voice, state } = runtime(t);
  const controller = new AbortController();
  let count = 0;
  await assert.rejects(voice.speak('cancel', reference, controller.signal, {
    onPcm() { count++; controller.abort(); },
  }), { name: 'AbortError' });
  assert.equal(count, 1);
  await assert.rejects(voice.speak('exit', reference), { code: 'VOICE_SERVER' });
  await voice.warm(reference);
  const pending = voice.speak('warm', reference);
  voice.stop();
  await assert.rejects(pending, { code: 'VOICE_SERVER' });
  assert.equal(state.starts, 3);
});

test('GPT-SoVITS checks its own port, preserves speed and streams 32 kHz fragments', async t => {
  const { voice, dir, state, install } = runtime(t, 'gpt-sovits');
  const { endpoint } = referenceVoiceServices['gpt-sovits'];
  install();
  assert.equal(await voice.available(endpoint), false);
  const source = join(dir, 'source/GPT_SoVITS');
  mkdirSync(join(source, 'TTS_infer_pack'), { recursive: true });
  writeFileSync(join(source, 'TTS_infer_pack/TTS.py'), '');
  mkdirSync(join(source, 'text/G2PWModel'), { recursive: true });
  const models = join(source, 'pretrained_models');
  for (const name of ['chinese-hubert-base', 'chinese-roberta-wwm-ext-large', 'gsv-v2final-pretrained']) {
    mkdirSync(join(models, name), { recursive: true });
    if (name.startsWith('chinese')) writeFileSync(join(models, name, 'pytorch_model.bin'), '');
  }
  for (const file of ['s1bert25hz-5kh-longer-epoch=12-step=369668.ckpt', 's2G2333k.pth']) {
    writeFileSync(join(models, 'gsv-v2final-pretrained', file), '');
  }
  assert.equal(await voice.available(endpoint + '?custom'), false);
  assert.equal(await voice.available(endpoint), true);
  assert.equal(state.port, 9880);
  state.free = false;
  assert.equal(await voice.available(endpoint), false);
  const frames = [];
  await voice.warm(reference);
  const audio = await voice.speak('speed', reference, undefined, {
    rate: 10, onPcm(pcm, rate) { frames.push({ pcm, rate }); },
  });
  assert.equal(state.starts, 1);
  assert.deepEqual(frames.map(frame => frame.rate), [32000, 32000]);
  assert.equal(audio.readUInt32LE(24), 32000);
  assert.deepEqual(Buffer.concat(frames.map(frame => frame.pcm)), audio.subarray(44));
  const buffered = await voice.speak('slow inference', reference, undefined, {
    onPcm() { assert.fail('do not play a fragment that will run out before the next one'); },
  });
  assert.deepEqual(buffered, audio);
});

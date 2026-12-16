import assert from 'node:assert/strict';
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { createZipVoice, zipVoiceReference } from '../desktop/zipvoice-tts.js';
import { prepareReferenceVoice, referenceSpeech } from '../desktop/reference-tts.js';
import { pcmToWav } from '../desktop/speech.js';

// Run the mock interpreter with Node explicitly; Windows cannot execute shebang files.
const mockInterpreter = { launch: (file, args, options) => spawn(process.execPath, [file, ...args], options) };

function chunks(...parts) {
  return new Response(new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  }));
}

test('ZipVoice validates reference audio and preserves its exact transcript', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'va-reference-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const referenceAudio = join(dir, 'voice.WAV');
  const referenceText = '一段参考录音';
  await assert.rejects(zipVoiceReference({ referenceAudio }), { code: 'VOICE_ZIPVOICE' });
  await assert.rejects(zipVoiceReference({ referenceAudio: join(dir, 'voice.txt'), referenceText }), { code: 'VOICE_ZIPVOICE' });
  await assert.rejects(zipVoiceReference({ referenceAudio, referenceText }), { code: 'VOICE_ZIPVOICE' });
  await writeFile(referenceAudio, 'reference');
  const { path, text, revision } = await zipVoiceReference({ referenceAudio, referenceText });
  assert.deepEqual([path, text], [referenceAudio, referenceText]);
  await writeFile(referenceAudio, 'changed reference');
  assert.notEqual((await zipVoiceReference({ referenceAudio, referenceText })).revision, revision);
  await truncate(referenceAudio, 16 * 1024 * 1024 + 1);
  await assert.rejects(zipVoiceReference({ referenceAudio, referenceText }), /30 秒/);
});

test('reference voice services use their native request formats and return playable WAV', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'va-external-tts-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const referenceAudio = join(dir, 'voice.wav');
  const referenceText = '你好，这是参考录音。';
  const pcm = Buffer.from([4, 0, 8, 0]);
  const wave = pcmToWav([pcm], pcm.length, 24_000);
  await writeFile(referenceAudio, wave);
  const signal = new AbortController().signal;
  const mock = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    if (url.endsWith('/tts')) {
      assert.equal(init.headers['Content-Type'], 'application/json');
      const json = JSON.parse(init.body);
      assert.equal(json.text, '百分之九十八。');
      assert.ok(json.ref_audio_path.endsWith('voice.wav'));
      assert.equal(json.prompt_text, referenceText);
      assert.equal(json.text_lang, 'zh');
      assert.equal(json.prompt_lang, 'zh');
      assert.equal(json.speed_factor, 1.15);
      assert.equal(json.streaming_mode, false);
      return new Response(wave, { headers: { 'Content-Type': 'audio/wav' } });
    }
    assert.equal(init.body.get('tts_text'), '百分之九十八。');
    assert.equal(init.body.get('prompt_text'), referenceText);
    assert.deepEqual(Buffer.from(await init.body.get('prompt_wav').arrayBuffer()), wave);
    return chunks(pcm.subarray(0, 1), pcm.subarray(1));
  });
  const gpt = await prepareReferenceVoice('gpt-sovits', { endpoint: 'http://127.0.0.1:9880/tts', referenceAudio, referenceText });
  const cosy = await prepareReferenceVoice('cosyvoice2', { endpoint: 'http://127.0.0.1:50000/inference_zero_shot', referenceAudio, referenceText });
  assert.deepEqual(await referenceSpeech('gpt-sovits', '百分之九十八。', gpt, signal, { rate: 15 }), wave);
  const converted = await referenceSpeech('cosyvoice2', '百分之九十八。', cosy, signal, { volume: -50 });
  assert.equal(converted.readUInt32LE(24), 24_000);
  assert.deepEqual(converted.subarray(44), Buffer.from([2, 0, 4, 0]));
  assert.equal(mock.mock.callCount(), 2);

  mock.mock.mockImplementation(async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }));
  await assert.rejects(referenceSpeech('cosyvoice2', '你好', cosy, signal), { code: 'VOICE_SERVER' });
  await assert.rejects(referenceSpeech('gpt-sovits', '你好', gpt, AbortSignal.abort(new Error('已停止'))), /已停止/);
  await assert.rejects(prepareReferenceVoice('gpt-sovits', { endpoint: 'file:///tts' }), { code: 'VOICE_CONFIG' });
});

test('ZipVoice handles warmup, synthesis, cancellation, and worker recovery', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'va-zipvoice-test-'));
  const python = join(dir, 'mock-python.cjs');
  const worker = createZipVoice('fixture-worker', mockInterpreter);
  t.after(async () => {
    worker.stop();
    await rm(dir, { recursive: true, force: true });
  });
  const wave = Buffer.alloc(46);
  wave.write('RIFF');
  await writeFile(python, `#!${process.execPath}
    const readline = require('node:readline');
    if (process.argv.at(-1) === 'missing') console.log(JSON.stringify({ id: 0, error: 'missing_model' }));
    else console.log(JSON.stringify({ id: 0, ok: true }));
    readline.createInterface({ input: process.stdin }).on('line', line => {
      const { id, text } = JSON.parse(line);
      const reply = text === '坏音频' ? { ok: true, audio: 'AAAA' } :
        text === '坏录音' ? { ok: false, error: 'invalid_reference' } :
        text === '无解码器' ? { ok: false, error: 'converter_missing' } : { ok: true, audio: '${wave.toString('base64')}' };
      console.log(JSON.stringify({ id, ...reply }));
    });
  `, { mode: 0o700 });
  const config = { python, modelDirectory: 'available' };
  const reference = { path: 'voice.wav', text: '原文' };
  const speak = (text, signal) => worker.speak(text, config, reference, signal, { rate: 0, volume: 0 });
  await worker.warm(config, reference);
  assert.deepEqual(await speak('合成'), wave);
  await assert.rejects(speak('坏录音'), /参考录音/);
  await assert.rejects(speak('无解码器'), /FFmpeg.*24 kHz/);
  const controller = new AbortController();
  const pending = speak('等待', controller.signal);
  controller.abort(new Error('用户取消'));
  await assert.rejects(pending, /用户取消/);
  await assert.rejects(speak('坏音频'), /音频无效/);
  assert.deepEqual(await speak('重新启动'), wave);
  await assert.rejects(worker.warm({ ...config, modelDirectory: 'missing' }, reference), /模型文件不完整/);
});

test('ZipVoice waits for model readiness before timing the queued synthesis', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'va-zipvoice-timeout-'));
  const python = join(dir, 'silent-python.cjs');
  const worker = createZipVoice('fixture-worker', mockInterpreter);
  t.after(async () => {
    worker.stop();
    await rm(dir, { recursive: true, force: true });
  });
  const loadComplete = join(dir, 'model-loaded');
  await writeFile(python, `#!${process.execPath}
    const { existsSync } = require('node:fs');
    const { createInterface } = require('node:readline');
    const model = process.argv.at(-1);
    const loading = setInterval(() => {
      if (model === 'never-ready' || !existsSync(model)) return;
      clearInterval(loading);
      console.log(JSON.stringify({ id: 0, ok: true }));
      createInterface({ input: process.stdin }).on('line', line => {
        const { id, text } = JSON.parse(line);
        if (!text) console.log(JSON.stringify({ id, ok: true }));
      });
    }, 5);
  `, { mode: 0o700 });
  const config = { python, modelDirectory: loadComplete };
  const reference = { path: 'voice.wav', text: '原文' };
  const settle = promise => promise.then(() => 'fulfilled', error => `rejected:${error.message}`);
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const warm = worker.warm(config, reference);
  let speakState = 'pending';
  const speaking = settle(worker.speak('一段文字', config, reference, undefined, { rate: 0, volume: 0 }));
  void speaking.then(state => { speakState = state; });
  t.mock.timers.tick(25_000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(speakState, 'pending');
  await writeFile(loadComplete, '');
  await warm;
  t.mock.timers.tick(14_999);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(speakState, 'pending');
  t.mock.timers.tick(1);
  if (process.platform === 'win32') {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(speakState, 'pending');
    t.mock.timers.tick(45_000);
  }
  assert.equal(await speaking, 'rejected:ZipVoice 语音合成超时。');

  const unavailable = settle(worker.warm({ ...config, modelDirectory: 'never-ready' }, reference));
  t.mock.timers.tick(120_000);
  assert.equal(await unavailable, 'rejected:ZipVoice 语音服务启动超时。');
});

for (const provider of ['gpt-sovits', 'cosyvoice2']) {
  test(provider + ' starts before EOF and streams the exact cached samples across odd packet boundaries', async t => {
    const rate = provider === 'gpt-sovits' ? 32000 : 24000;
    const pcm = Buffer.alloc(24008);
    for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(i - 12000, i);
    const prefix = provider === 'gpt-sovits' ? pcmToWav([], 0, rate) : Buffer.alloc(0);
    const dir = await mkdtemp(join(tmpdir(), 'va-stream-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const path = join(dir, 'test.wav');
    await writeFile(path, pcmToWav([pcm], pcm.length, rate));
    const first = Promise.withResolvers();
    let stream;
    t.mock.method(globalThis, 'fetch', async (_, init) => {
      if (provider === 'gpt-sovits') assert.equal(JSON.parse(init.body).streaming_mode, true);
      return new Response(new ReadableStream({ start(controller) {
        stream = controller;
        const bytes = Buffer.concat([prefix, pcm.subarray(0, 15001)]);
        controller.enqueue(bytes.subarray(0, 13));
        controller.enqueue(bytes.subarray(13));
      } }));
    });
    const frames = [];
    const request = referenceSpeech(provider, '这是测试。', {
      endpoint: 'http://localhost', reference: { path, text: '参考。' },
    }, new AbortController().signal, { volume: -50, onPcm(block, sampleRate) {
      assert.equal(sampleRate, rate);
      frames.push(block);
      first.resolve();
    } });
    await Promise.race([first.promise, request]);
    assert.equal(frames.length, 1);
    stream.enqueue(pcm.subarray(15001, 24005));
    stream.enqueue(pcm.subarray(24005));
    stream.close();
    const wave = await request;
    assert.equal(wave.readUInt32LE(40), pcm.length);
    assert.deepEqual(Buffer.concat(frames), wave.subarray(44));
    assert.equal(wave.readInt16LE(44), -6000);
  });
}

test('GPT-SoVITS retries a rejected streaming format before playback', async t => {
  const pcm = Buffer.alloc(200);
  const wave = pcmToWav([pcm], pcm.length, 32000);
  const modes = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    modes.push(JSON.parse(init.body).streaming_mode);
    return modes.length === 1 ? new Response(null, { status: 422 }) : new Response(wave);
  });
  const audio = await referenceSpeech('gpt-sovits', '你好', {
    endpoint: 'http://localhost', reference: { path: 'test.wav', text: '测试' },
  }, new AbortController().signal, { onPcm: assert.fail });
  assert.deepEqual(modes, [true, false]);
  assert.deepEqual(audio, wave);
});

test('stopping streamed playback cancels queued buffers and ignores late packets', async t => {
  const { createVoice } = await import('../desktop/voice.js');
  const originalWindow = globalThis.window, originalContext = globalThis.AudioContext;
  t.after(() => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    if (originalContext === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = originalContext;
  });
  let receive, starts = 0, stops = 0;
  const timeline = [];
  globalThis.AudioContext = class {
    currentTime = 1;
    createAnalyser() { return { connect() {} }; }
    createBuffer(_, length, rate) {
      return { duration: length / rate, getChannelData: () => new Float32Array(length) };
    }
    createBufferSource() {
      return { connect() {}, disconnect() {}, start(at) { timeline.push(at); }, stop() { stops++; this.onended(); } };
    }
    async resume() {}
  };
  const pending = Promise.withResolvers();
  globalThis.window = { va: { speech(id, text, onPcm) { receive = onPcm; return pending.promise; } } };
  const controller = new AbortController();
  const playback = createVoice().prepare(4, '你好', controller.signal, () => starts++);
  const pcm = new Int16Array(6000).buffer;
  receive(pcm, 24000);
  receive(pcm, 24000);
  assert.deepEqual(timeline, [1, 1.25]);
  assert.equal(starts, 1);
  controller.abort();
  receive(pcm, 24000);
  pending.resolve({ streamed: true });
  await assert.rejects(playback, { name: 'AbortError' });
  assert.equal(stops, 2);
  assert.equal(timeline.length, 2);
});

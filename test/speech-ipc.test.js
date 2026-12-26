import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';

const preload = readFileSync(new URL('../desktop/preload.cjs', import.meta.url), 'utf8');
const channel = 'va:speech-pcm';

function bridge(invoke) {
  const ipcRenderer = Object.assign(new EventEmitter(), { invoke });
  let speech;
  const contextBridge = { exposeInMainWorld: (_, api) => { speech = api.speech; } };
  runInNewContext(preload, {
    require: () => ({ ipcRenderer, contextBridge }), process, setTimeout, clearTimeout,
  });
  return { speech, ipcRenderer, send: (id, bytes) => ipcRenderer.emit(channel, {}, id, new ArrayBuffer(bytes), 24000) };
}

test('speech waits for every PCM block even when the invoke response overtakes audio', async () => {
  const reply = Promise.withResolvers();
  const { speech, send, ipcRenderer } = bridge(() => reply.promise);
  const blocks = [];
  const playback = speech(7, '测试', (data, rate) => blocks.push([data.byteLength, rate]));
  send(7, 65536);
  reply.resolve({ streamed: true, pcmBytes: 131200 });
  await tick();
  assert.equal(ipcRenderer.listenerCount(channel), 1);
  send(8, 65536);
  send(7, 65536);
  await tick();
  assert.equal(ipcRenderer.listenerCount(channel), 1);
  send(7, 128);
  await playback;
  assert.equal(ipcRenderer.listenerCount(channel), 0);
  assert.deepEqual(blocks, [[65536, 24000], [65536, 24000], [128, 24000]]);
});

test('a completed stream, cached audio and canceled requests do not leave speech listeners', async () => {
  const { speech, send, ipcRenderer } = bridge(async (_, id) => {
    if (id === 1) {
      send(id, 512);
      return { streamed: true, pcmBytes: 512 };
    }
    if (id === 2) return { audio: new ArrayBuffer(16) };
    throw new Error('canceled');
  });
  assert.equal((await speech(1, '测试', () => {})).pcmBytes, 512);
  assert.equal((await speech(2, '测试', assert.fail)).audio.byteLength, 16);
  await assert.rejects(speech(3, '测试', assert.fail), /canceled/);
  assert.equal(ipcRenderer.listenerCount(channel), 0);
});

test('a missing final PCM block times out and releases the listener', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { speech, ipcRenderer } = bridge(async () => ({ streamed: true, pcmBytes: 24 }));
  const check = assert.rejects(speech(1, '测试', assert.fail), /超时/);
  await tick();
  t.mock.timers.tick(5000);
  await check;
  assert.equal(ipcRenderer.listenerCount(channel), 0);
});

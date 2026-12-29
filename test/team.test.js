import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { markSpeaking, peerSpeaking, speechTurn } from '../desktop/team-speech.js';
test('only another live speaker suppresses microphone input, stale playback markers are removed', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-speakers-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  assert.equal(peerSpeaking(directory), false);
  await writeFile(join(directory, 'playing'), String(process.ppid));
  assert.equal(peerSpeaking(directory), true);
  await writeFile(join(directory, 'playing'), '99999999');
  assert.equal(peerSpeaking(directory), false);
  const release = await speechTurn(directory, new AbortController().signal);
  const clear = markSpeaking(directory);
  assert.equal(peerSpeaking(directory), false);
  await clear();
  await release();
  assert.deepEqual(await readdir(directory), []);
});

test('speech tickets serialize concurrent speakers, skip dead processes and clean up aborted waiters', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-speech-turns-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'choosing-99999999-abcd'), '');
  const controller = new AbortController();
  const first = await speechTurn(directory, controller.signal);
  const waiter = new AbortController();
  const waiting = speechTurn(directory, waiter.signal);
  await delay(20);
  waiter.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
  await first();
  let speakers = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    const release = await speechTurn(directory, controller.signal);
    try {
      assert.equal(++speakers, 1);
      await delay(20);
    } finally { speakers--; await release(); }
  }));
  assert.deepEqual(await readdir(directory), []);
});

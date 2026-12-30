import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { startDockerBots } from '../desktop/docker-bots.js';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'va-docker-'));
  const calls = [];
  const errors = [];
  const folder = join(root, 'astrbot');
  await mkdir(folder, { mode: 0o700 });
  const host = await startDockerBots(root, async command => {
    calls.push(command);
    return { accepted: true };
  }, error => errors.push(error));
  t.after(async () => {
    host.close();
    await rm(root, { force: true, recursive: true });
    assert.deepEqual(errors, []);
  });
  const session = await readFile(join(folder, '.va-session'), 'utf8');
  async function send(input) {
    const base = join(folder, randomUUID().replaceAll('-', ''));
    const payload = JSON.stringify({ session, deadline: Date.now() + 5000, ...input });
    await writeFile(base + '.tmp', payload);
    await rename(base + '.tmp', base + '.request');
    for (let i = 0; i < 250; i++) {
      try { return JSON.parse(await readFile(base + '.response', 'utf8')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      await delay(20);
    }
    assert.fail('No response');
  }
  return { calls, send, host, folder };
}

test('directory bridge pins the platform and cannot dispatch arbitrary desktop commands', async t => {
  const { send, calls } = await fixture(t);
  const replies = await Promise.all([
    send({ op: 'present', platform: 'openclaw', text: '你好', origin: { target: 'room' } }),
    send({ op: 'configuration' }), send({ op: 'say', speech: 'x'.repeat(9000) }),
    send({ op: 'perform', action: '../invalid' }), send({ op: 'status', deadline: 1 }),
    send({ op: 'status', session: 'old' }),
  ]);
  assert.deepEqual(replies.map(reply => reply.ok), [true, false, false, false, false, false]);
  assert.deepEqual(calls, [{ type: 'bot-present', platform: 'astrbot', text: '你好', origin: { target: 'room' } }]);
});

test('closing VA clears the session marker and stops dispatching', async t => {
  const { host, folder, calls } = await fixture(t);
  host.close();
  assert.deepEqual(await readdir(folder), []);
  await writeFile(join(folder, 'a'.repeat(32) + '.request'), '{}');
  await delay(100);
  assert.equal(calls.length, 0);
  assert.equal((await readdir(folder)).length, 1);
});

test('AstrBot sends IM input directly and reads validation errors', async t => {
  const { folder, calls } = await fixture(t);
  try {
    await promisify(execFile)(process.platform === 'win32' ? 'python' : 'python3',
      ['test/fixtures/astrbot-directory.py', folder], { timeout: 12000 });
  } catch (error) {
    if (error.code === 'ENOENT') return t.skip('Python unavailable');
    throw error;
  }
  assert.deepEqual(calls, [{ type: 'bot-input', platform: 'astrbot', origin: { target: 'channel' }, text: '挥手' }]);
  assert.deepEqual(await readdir(folder), ['.va-session']);
});

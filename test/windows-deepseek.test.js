import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { bridgeTurn, startWindowsDeepSeekBridge } from '../desktop/windows-deepseek-plugin.js';
import { deepSeekPresetUnsupported, installWindowsDeepSeekBridge, runWindowsDeepSeek } from '../desktop/windows-deepseek.js';
import { createLocalAgent } from '../desktop/local-agent.js';

const sessionId = 'session-' + randomUUID();
const input = { sessionId, prompt: '角色提示', message: '你好' };
const record = (seq, text) => ({ event: { seq, type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text }] } } } });
function controller(t, overrides = {}) {
  return {
    state: t.mock.fn(async () => ({ cursor: 10, running: false, queue: [], pendingInput: [] })),
    prompt: t.mock.fn(async () => ({ accepted: true })),
    wait: t.mock.fn(async () => ({ reason: 'idle', output: { records: [record(9, '旧消息'), record(14, '新回复'), record(12, '中间回复')] } })),
    cancel: t.mock.fn(), ...overrides,
  };
}

test('DeepSeek bridge sends exactly once to the same standard session and filters old replies', async t => {
  const api = controller(t);
  const id = randomUUID();
  assert.deepEqual(await bridgeTurn(api, input, id, new AbortController().signal), { reply: '新回复', sessionId });
  assert.equal(api.prompt.mock.callCount(), 1);
  assert.deepEqual(api.prompt.mock.calls[0].arguments[0], { requestId: id, sessionId, mode: 'queue', content: [{ type: 'text', text: '角色提示\n\n用户消息：\n你好' }] });
  assert.equal(api.wait.mock.calls[0].arguments[0].afterSeq, 10);
  assert.equal(api.cancel.mock.callCount(), 0);
});

test('DeepSeek busy sessions reject before admitting a prompt', async t => {
  const api = controller(t, { state: async () => ({ cursor: 10, running: true }) });
  await assert.rejects(bridgeTurn(api, input, randomUUID(), new AbortController().signal), { code: 'AGENT_BUSY' });
  assert.equal(api.prompt.mock.callCount(), 0);
  assert.equal(api.cancel.mock.callCount(), 0);
});

test('DeepSeek desktop follows the requested prompt language and preserves the user message', async t => {
  const api = controller(t);
  await bridgeTurn(api, { ...input, language: 'en', prompt: 'Reply in English.' }, randomUUID(), new AbortController().signal);
  assert.equal(api.prompt.mock.calls[0].arguments[0].content[0].text, 'Reply in English.\n\nUser message:\n你好');
});

test('DeepSeek waits through timeouts and does not replay an accepted turn after failure', async t => {
  const api = controller(t);
  api.wait.mock.mockImplementationOnce(async () => ({ reason: 'timeout' }));
  assert.equal((await bridgeTurn(api, input, randomUUID(), new AbortController().signal)).reply, '新回复');
  assert.equal(api.prompt.mock.callCount(), 1);
  const broken = controller(t, { wait: async () => { throw new Error('等待中断'); } });
  await assert.rejects(bridgeTurn(broken, input, randomUUID(), new AbortController().signal), /等待中断/);
  assert.equal(broken.prompt.mock.callCount(), 1);
  assert.deepEqual(broken.cancel.mock.calls[0].arguments, [{ sessionId }]);
});

test('DeepSeek cancellation after admission cancels only the admitted session', async t => {
  const cancel = new AbortController();
  const api = controller(t, { wait: async (_, signal) => { await setTimeout(5000, undefined, { signal }); } });
  const pending = bridgeTurn(api, input, randomUUID(), cancel.signal);
  await setTimeout(10);
  cancel.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.deepEqual(api.cancel.mock.calls[0].arguments, [{ sessionId }]);
});

test('DeepSeek bridge installer preserves user configuration and is idempotent', async t => {
  const home = await mkdtemp(join(tmpdir(), 'va-dsh-install-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const profile = join(home, 'profiles/desktop');
  await mkdir(profile, { recursive: true });
  const path = join(profile, 'cordis.patch.yml');
  const original = '# user settings\n- id: ui-chat\n  config:\n    transcriptView: standard\n';
  await writeFile(path, original);
  const endpoint = join(home, 'endpoint.json');
  assert.deepEqual(await installWindowsDeepSeekBridge({ home, endpoint }), { restart: true });
  const installed = await readFile(path, 'utf8');
  assert.ok(installed.startsWith(original));
  assert.match(installed, /va-windows-bridge/);
  const clientPackage = JSON.parse(await readFile(join(profile, 'va-harness', 'package.json'), 'utf8'));
  assert.equal(clientPackage.dsh.client.platform, 'web');
  assert.match(await readFile(join(profile, 'va-harness', 'client.js'), 'utf8'), /openSession/);
  assert.deepEqual(await installWindowsDeepSeekBridge({ home, endpoint }), { restart: false });
  assert.equal(await readFile(path, 'utf8'), installed);
});

test('Windows bridge re-reads a rotated endpoint but never repeats a written request', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-dsh-rotate-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const endpoint = join(directory, 'endpoint.json');
  const pipe = () => String.raw`\\.\pipe\va-deepseek-${randomUUID()}`;
  const fresh = { pipe: pipe(), token: 'b'.repeat(64) };
  const mic = new AbortController();
  const received = [];
  const server = createServer(socket => socket.once('data', chunk => {
    const request = JSON.parse(chunk);
    received.push([request.token, request.input.message]);
    mic.abort();
    if (received.length === 1) socket.end(JSON.stringify({ ok: true, sessionId, reply: '已恢复' }) + '\n');
    else socket.end();
  }));
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(fresh.pipe, resolve); });
  } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code) && error.syscall === 'listen') return t.skip('Pipe listen restricted');
    throw error;
  }
  t.after(() => server.close());
  await writeFile(endpoint, JSON.stringify({ pipe: pipe(), token: 'a'.repeat(64) }));
  const { signal } = new AbortController();
  const [reply] = await Promise.all([
    runWindowsDeepSeek({}, input, signal, { endpoint, connectSignal: mic.signal }),
    setTimeout(30).then(() => writeFile(endpoint, JSON.stringify(fresh))),
  ]);
  assert.equal(reply.reply, '已恢复');
  await assert.rejects(runWindowsDeepSeek({}, { ...input, message: '下一句' }, signal, { endpoint }), { code: 'AGENT_FAILED' });
  assert.deepEqual(received, [[fresh.token, '你好'], [fresh.token, '下一句']]);
});

test('Windows bridge cancels a pending reconnect when the user stops listening', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-dsh-abort-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const endpoint = join(directory, 'endpoint.json');
  const controller = new AbortController();
  await writeFile(endpoint, JSON.stringify({ pipe: String.raw`\\.\pipe\va-deepseek-${randomUUID()}`, token: 'a'.repeat(64) }));
  const pending = runWindowsDeepSeek({}, input, new AbortController().signal, { endpoint, connectSignal: controller.signal });
  await Promise.all([assert.rejects(pending, { name: 'AbortError' }), setTimeout(20).then(() => controller.abort())]);
});

test('Windows bridge uses an authenticated pipe and rejects invalid tokens before admission',
  { skip: process.platform !== 'win32' }, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'va-dsh-pipe-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const endpoint = join(directory, 'endpoint.json');
    const api = controller(t);
    const close = await startWindowsDeepSeekBridge(api, endpoint);
    t.after(close);
    assert.deepEqual(await runWindowsDeepSeek({}, input, new AbortController().signal, { endpoint }), { reply: '新回复', sessionId });
    const info = JSON.parse(await readFile(endpoint, 'utf8'));
    const rejected = await new Promise((resolve, reject) => {
      const socket = createConnection(info.pipe);
      socket.setEncoding('utf8');
      socket.on('error', reject);
      socket.once('connect', () => socket.write(JSON.stringify({ token: 'invalid', input, requestId: randomUUID() }) + '\n'));
      let response = '';
      socket.on('data', chunk => { response += chunk; });
      socket.on('end', () => resolve(JSON.parse(response)));
    });
    assert.equal(rejected.ok, false);
    assert.match(rejected.error.message, /认证失败/);
    assert.equal(api.prompt.mock.callCount(), 1);
  });

test('only the explicit one-shot preset rejection can activate the Windows fallback', () => {
  assert.equal(deepSeekPresetUnsupported(new Error('dsh: session "session-123" runs under agent preset "standard", which the one-shot runner does not compose')), true);
  for (const message of ['API request failed', 'Permission denied', 'already owned by an active write handle']) {
    assert.equal(deepSeekPresetUnsupported(new Error(message)), false);
  }
});

test('Windows VA falls back from the real one-shot rejection to the same desktop session',
  { skip: process.platform !== 'win32' }, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'va-dsh-resume-'));
    const previousAppData = process.env.APPDATA;
    process.env.APPDATA = directory;
    const api = controller(t);
    const close = await startWindowsDeepSeekBridge(api, join(directory, 'VA Desktop/deepseek-bridge.endpoint.json'));
    t.after(async () => {
      await close();
      if (previousAppData === undefined) delete process.env.APPDATA;
      else process.env.APPDATA = previousAppData;
      await rm(directory, { recursive: true, force: true });
    });
    const shim = join(directory, 'dsh.cmd');
    await writeFile(shim, `@echo off\r\necho dsh: session "${sessionId}" runs under agent preset "standard", which the one-shot runner does not compose 1>&2\r\nexit /b 1\r\n`);
    const agent = createLocalAgent({
      getConfig: async () => ({ provider: 'deepseekharness', cwd: directory, deepseekharness: { command: shim } }),
      getPrompt: async () => '角色提示', parseReply: text => ({ speech: text }), presentReply: () => false,
      sessionPath: join(directory, 'sessions.json'), launchDirectory: directory,
    });
    await agent.bind(sessionId);
    const reply = await agent.send('你好');
    assert.equal(reply.sessionId, sessionId);
    assert.equal(reply.reply, '新回复');
    assert.equal(api.prompt.mock.callCount(), 1);
    assert.equal(api.prompt.mock.calls[0].arguments[0].sessionId, sessionId);
  });

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { windowsAudioCapabilities, windowsAudioSource } from '../desktop/windows-audio.js';
import { openWindowsCodexDesktop } from '../desktop/windows-agent.js';
import { windowsMusicConfig, windowsMusicStatus, launchWindowsMusic } from '../desktop/windows-music.js';
import { registerWindowsRole, requestWindowsVA } from '../desktop/windows-deepseek-plugin.js';
import { upgradeWindowsRolePrompt } from '../desktop/windows-role-prompt.js';

test('Windows audio scope respects the OS capability and never falls back from process capture', () => {
  const old = windowsAudioCapabilities('10.0.19045');
  const current = windowsAudioCapabilities('10.0.22631');
  assert.equal(old.processLoopback, false);
  assert.equal(current.processLoopback, true);
  assert.equal(windowsAudioSource(undefined, current), 'doubao');
  assert.equal(windowsAudioSource(undefined, old), 'system');
  assert.throws(() => windowsAudioSource('doubao', old), { code: 'AUDIO_PROCESS_UNSUPPORTED' });
  assert.throws(() => windowsAudioSource('other', current), { code: 'INVALID_REQUEST' });
});

test('Windows Codex opens desktop URLs and reports launch failures for terminal fallback', async () => {
  const urls = [];
  const options = { openExternal: async url => { urls.push(new URL(url)); } };
  const id = randomUUID();
  assert.equal(await openWindowsCodexDesktop(id, 'D:\\项目 路径', options), true);
  assert.equal(urls[0].href.split('?')[0], 'codex://threads/' + id);
  assert.equal(urls[0].searchParams.get('path'), 'D:\\项目 路径');
  assert.equal(await openWindowsCodexDesktop(null, undefined, options), true);
  assert.equal(urls[1].pathname, '/new');
  assert.equal(await openWindowsCodexDesktop('invalid', undefined, options), false);
  assert.equal(await openWindowsCodexDesktop(id, undefined, { openExternal: async () => { throw Error('no protocol'); } }), false);
});

test('Windows role migration preserves custom prose and corrects only generated CLI instructions', () => {
  const prompt = '自定义角色背景。\n用 CLI 操作桌面角色\n- 每个动作都可以用 `--say` 配上你为当前对话写的台词，同时播放动作、语音和字幕。例子。省略 `--say` 时使用配置的默认台词。加上表情。\n- 用 `va selfie --out /tmp/va-selfie.png` 自拍。\n{{actionCommands}}';
  const upgraded = upgradeWindowsRolePrompt(prompt);
  assert.ok(upgraded.startsWith('自定义角色背景。'));
  assert.doesNotMatch(upgraded, /默认台词|--say/);
  assert.match(upgraded, /va camera/);
  assert.match(upgraded, /\.\/va-selfie.png/);
  assert.equal(upgradeWindowsRolePrompt(upgraded), upgraded);
  assert.equal(upgradeWindowsRolePrompt('用户自己写的 --say 说明。'), '用户自己写的 --say 说明。');
});

test('Windows role and navigation use the original session and require the navigation header', async () => {
  const hooks = new Map();
  let route;
  const host = { systemPrompt: { section: () => {} }, on: (event, callback) => hooks.set(event, callback),
    connection: { fetch: { register: value => { route = value; } } } };
  const calls = [];
  registerWindowsRole({ inject: (_names, callback) => callback(host) }, async command => {
    calls.push(command);
    return command.type === 'deepseek-context' ? { prompt: '已绑定角色' } : { navigation: { id: 'selected', token: 'ack' } };
  });
  const sessionId = 'session-' + randomUUID();
  const assembly = { sections: [{ name: 'unrelated', text: 'keep' }, { name: 'va-windows-bridge', text: '' }] };
  const context = { session: { id: sessionId }, signal: new AbortController().signal };
  const result = await hooks.get('system-prompt/assemble')(null, context, async () => assembly);
  assert.deepEqual(calls[0], { type: 'deepseek-context', sessionId });
  assert.equal(result.sections[0].text, 'keep');
  assert.equal(result.sections[1].text, '已绑定角色');
  await hooks.get('system-prompt/assemble')(null, { ...context, session: { id: sessionId, header: { origin: 'subagent' } } }, async () => assembly);
  assert.equal(calls.length, 1);
  assert.equal((await route.fetch(new Request('https://local/api/va-desktop-navigation'))).status, 403);
  const response = await route.fetch(new Request('https://local/api/va-desktop-navigation?done=ack', { headers: { 'x-va-navigation': '1' } }));
  assert.equal((await response.json()).token, 'ack');
  assert.deepEqual(calls.at(-1), { type: 'deepseek-navigation', done: 'ack' });
});

test('Windows role reads the random VA control pipe and tolerates a stopped desktop',
  { skip: process.platform !== 'win32' }, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'va-role-pipe-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const id = randomUUID();
    const endpoint = join(directory, 'control.endpoint');
    await writeFile(endpoint, id);
    const server = createServer(socket => socket.once('data', input => {
      const command = JSON.parse(input);
      assert.equal(command.type, 'deepseek-context');
      socket.end(JSON.stringify({ ok: true, prompt: '来自本机' }) + '\n');
    }));
    await new Promise(resolve => server.listen('\\\\.\\pipe\\va-desktop-' + id, resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    assert.equal((await requestWindowsVA({ type: 'deepseek-context' }, { endpoint })).prompt, '来自本机');
    await writeFile(endpoint, 'invalid');
    assert.equal(await requestWindowsVA({}, { endpoint }), undefined);
  });

test('Windows music checks missing files before loading and launches only the selected local worker', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-music-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const config = windowsMusicConfig({}, { python: join(directory, 'python.exe'), directory });
  assert.throws(() => windowsMusicConfig({ python: 'bad\0path' }), { code: 'VOICE_CONFIG' });
  let started = false;
  const resources = { script: join(directory, 'worker.py'), binary: join(directory, 'capture.exe'), run: () => { started = true; } };
  const missing = await windowsMusicStatus(config, resources);
  assert.equal(missing.ready, false);
  assert.equal(started, false);
  assert.match(missing.setup.command, /setup-windows-music/);
  await mkdir(config.modelDirectory, { recursive: true });
  for (const path of [config.python, resources.script, resources.binary, join(config.modelDirectory, 'model.int8.onnx'), join(config.modelDirectory, 'class_labels_indices.csv')]) await writeFile(path, 'fixture');
  const ready = await windowsMusicStatus(config, { ...resources, run: (_file, args, options, callback) => {
    assert.ok(args.includes('--check')); assert.equal(options.windowsHide, true);
    callback(null, '{"ok":true}');
  } });
  assert.equal(ready.ready, true);
  const child = new EventEmitter();
  assert.equal(launchWindowsMusic(config, { ...resources, launch: (file, args, options) => {
    assert.equal(file, config.python); assert.ok(args.includes('--system-output'));
    assert.equal(options.windowsHide, true); return child;
  } }), child);
});

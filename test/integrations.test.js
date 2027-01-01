import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { checkBotRoute, configureIntegration, integrationMode, modes, screenMode } from '../desktop/integration.js';
import { createLocalAgent } from '../desktop/local-agent.js';
import { ControlError } from '../lib/control.js';
import { readCodexSession } from '../lib/current-codex.js';
import { stopWindowsAgent } from '../desktop/windows-agent.js';

test('Windows Agent cleanup settles when a descendant keeps output pipes open', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const child = Object.assign(new EventEmitter(), {
    pid: 42, exitCode: null, signalCode: null,
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    kill() {
      this.exitCode = 0;
      this.emit('exit', 0);
    },
  });
  let completed = false;
  const cleanup = stopWindowsAgent(child, (_file, _args, _options, callback) => callback(new Error('taskkill failure')));
  void cleanup.then(() => { completed = true; });
  assert.equal(child.exitCode, 0);
  t.mock.timers.tick(5499);
  await Promise.resolve();
  assert.equal(completed, false);
  t.mock.timers.tick(1);
  await cleanup;
  assert.equal(completed, true);
  assert.ok([child.stdin, child.stdout, child.stderr].every(stream => stream.destroyed));
  assert.equal(child.listenerCount('close'), 0);
});

test('only the selected integration accepts bot traffic or routes screenshot recognition', () => {
  const routes = {
    astrbot: { enabled: true, target: 'room-a' },
    openclaw: { enabled: true, target: 'room-b', channel: 'telegram', accountId: 'default' },
  };
  const config = { channels: routes, localAgent: { provider: 'codex' } };
  assert.equal(integrationMode({}), 'off');
  assert.equal(integrationMode(config), 'off');
  assert.equal(integrationMode({ mode: 'api', localAgent: { provider: 'codex' } }), 'off');
  assert.equal(integrationMode({ mode: 'doubao' }), 'doubao-client');
  for (const mode of modes) {
    const next = configureIntegration(config, { mode });
    assert.equal(integrationMode(next), mode);
    assert.equal(Boolean(checkBotRoute(next, 'astrbot', { target: 'room-a' })), mode === 'astrbot');
    assert.equal(Boolean(checkBotRoute(next, 'openclaw', routes.openclaw)), mode === 'openclaw');
    assert.equal(screenMode(mode), mode === 'local' ? mode : null);
  }
  assert.equal(checkBotRoute(configureIntegration(config, { mode: 'openclaw' }), 'openclaw',
    { ...routes.openclaw, accountId: 'other' }), null);
});

test('a local Agent reply is only shown as text when the same turn already played it', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-agent-speech-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const script = join(directory, 'agent.cjs');
  const line = '新角色已就位。';
  await writeFile(script, `console.log(JSON.stringify({ sessionId: 'session-1', reply: ${JSON.stringify(line)} }));`);
  const presented = [];
  const agent = createLocalAgent({
    getConfig: async () => ({ provider: 'custom', speakReplies: true, custom: { command: process.execPath, args: [script] } }),
    getPrompt: async () => '角色',
    parseReply: speech => ({ speech }),
    presentReply: (speech, readAloud) => { presented.push({ speech, readAloud }); return true; },
    sessionPath: join(directory, 'sessions.json'),
    launchDirectory: directory,
  });
  const send = (manual, played) => agent.send('切换角色', {
    onDispatch: () => { if (manual) agent.trackManualSpeech(manual, Promise.resolve(played)); },
  });
  assert.equal((await send(line, true)).spoken, true);
  await send();
  await send(line, false);
  await send('不同的台词。', true);
  assert.deepEqual(presented, [false, true, true, true].map(readAloud => ({ speech: line, readAloud })));
});

test('only a successfully queued group in the same turn owns the host narration', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-agent-group-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const presented = [], stages = [];
  const agent = createLocalAgent({
    getConfig: async () => ({ provider: 'custom', speakReplies: true, custom: {
      command: process.execPath, args: ['-e', 'console.log(JSON.stringify({sessionId:"one",reply:"Done"}))'],
    } }),
    sessionPath: join(directory, 'sessions.json'), launchDirectory: directory,
    getPrompt: async () => '角色', parseReply: speech => ({ speech }),
    presentReply: speech => { presented.push(speech); return true; },
  });
  await agent.bind('one');
  const send = async (sessionId, start) => {
    let playback;
    const result = await agent.send('安排发言', {
      onGroupStage: stage => stages.push(stage),
      onDispatch: () => {
        playback = agent.trackGroupPlayback({ provider: 'custom', sessionId }, start).catch(error => error);
      },
    });
    return [result.spoken, await playback];
  };
  const busy = new Error('busy');
  assert.deepEqual(await send('one', async () => { throw busy; }), [true, busy]);
  assert.deepEqual(await send('other', async () => 'other'), [true, 'other']);
  let complete;
  assert.deepEqual(await send('one', async done => { complete = done; return 'ok'; }), [false, 'ok']);
  assert.deepEqual(stages, ['queued']);
  complete('completed');
  assert.deepEqual(stages, ['queued', 'completed']);
  assert.equal((await agent.send('下一个问题')).spoken, true);
  assert.deepEqual(presented, ['Done', 'Done', 'Done']);
});

test('local agent uses the selected executable, injects the prompt and resumes its session', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-agent-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const script = join(directory, 'agent.cjs');
  await writeFile(script, [
    "const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));",
    'const { sessionId, prompt, image } = input;',
    'console.log(JSON.stringify({ sessionId: sessionId ?? "session-1", reply: JSON.stringify({ sessionId, prompt, image }) }));',
  ].join('\n'));
  let config = { provider: 'custom', allowMultipleSessions: true, custom: { command: process.execPath, args: [script] } };
  const replyEvents = [];
  const agent = createLocalAgent({
    getConfig: async () => config,
    updateConfig: async edit => { config = await edit(config); },
    getPrompt: async () => '角色\n附加内容',
    parseReply: speech => ({ speech }),
    presentReply: speech => { replyEvents.push(JSON.parse(speech).sessionId); return true; },
    onReplySessionsRemoved: scopes => replyEvents.push([...scopes]),
    sessionPath: join(directory, 'sessions.json'),
    launchDirectory: directory,
  });
  await agent.monitorReplies(true);
  assert.deepEqual(replyEvents.splice(0), []);
  const first = await agent.send('你好');
  assert.equal(first.provider, 'custom');
  assert.equal(JSON.parse(first.reply).sessionId, null);
  assert.equal(JSON.parse(first.reply).prompt, '角色\n附加内容');
  assert.equal(JSON.parse((await agent.send('再说')).reply).sessionId, 'session-1');
  assert.deepEqual(replyEvents.splice(0), [null, 'session-1']);
  const [firstSession] = (await agent.status()).sessionHistory;
  await agent.bind('session-2');
  await agent.configure({ speakReplies: true });
  assert.deepEqual(replyEvents.splice(0), [['custom:session-1']]);
  const [secondSession] = (await agent.status()).sessionHistory;
  await agent.restoreSession(firstSession.ref);
  await agent.unbindSession(secondSession.ref);
  assert.deepEqual(replyEvents.splice(0), [['custom:session-2']]);
  await agent.unbindSession(firstSession.ref);
  assert.deepEqual(replyEvents.splice(0), [['custom:session-1']]);
  const observer = await agent.prepareObservation();
  const image = { mime: 'image/jpeg', data: 'fixture' };
  assert.deepEqual(JSON.parse(await observer({ frame: image, message: '看看', prompt: '识别', signal: new AbortController().signal })),
    { sessionId: null, prompt: '识别', image });
  config = { provider: 'deepseekharness' };
  await assert.rejects(agent.prepareObservation(), { code: 'AGENT_IMAGE_UNSUPPORTED' });
});

test('Antigravity creates and resumes text conversations through the official JSON stream', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-antigravity-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const id = '7e48ca9a-bd60-41fc-a9ac-bf45085fbfe8';
  const otherId = 'e8d4c328-22fc-4878-b43e-707ce96c9c3e';
  const script = join(directory, 'agy');
  const command = process.platform === 'win32' ? script + '.cmd' : script;
  await writeFile(script, `#!${process.execPath}\n` + [
    "const args = process.argv.slice(2);",
    "const emit = value => console.log(JSON.stringify(value));",
    "if (args[0] === 'acp') {",
    "  const fs = require('node:fs');",
    "  const lines = require('node:readline').createInterface({ input: process.stdin });",
    "  lines.on('line', line => {",
    "    const { id: request, method, params } = JSON.parse(line);",
    "    const ok = result => emit({ jsonrpc: '2.0', id: request, result });",
    "    if (method === 'initialize') ok({ protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {}, close: {} } } });",
    "    else if (method === 'session/resume') {",
    `      if (params.sessionId === '${id}' || (params.sessionId === '${otherId}' && fs.existsSync('second-session'))) ok({});`,
    "      else emit({ jsonrpc: '2.0', id: request, error: { code: -32002, message: 'Session unavailable' } });",
    "    } else if (method === 'session/close') ok({});",
    "    else process.exit(1);",
    "  });",
    "  return;",
    "}",
    "const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));",
    "const resumed = args.includes('--conversation') ? args[args.indexOf('--conversation') + 1] : null;",
    "emit({ event: 'step_update', step_update: { text_delta: '中间输出' } });",
    `const conversation_id = input.message.content.endsWith('错误会话') ? '${otherId}' : (resumed ?? '${id}');`,
    "if (input.message.content.endsWith('CLI 错误')) {",
    "  emit({ event: 'result', result: { conversation_id, status: 'ERROR', error: '需要登录' } });",
    "} else {",
    String.raw`  const expected = '星神\n' + '角色设定'.repeat(9000) + '\n\n用户消息：\n';`,
    "  const response = JSON.stringify({ args, event: input.event, message: input.message.content.replace(expected, '') });",
    "  emit({ event: 'result', result: { conversation_id, status: 'SUCCESS', response } });",
    "}",
  ].join('\n'), { mode: 0o700 });
  if (process.platform === 'win32') await writeFile(command, `@"${process.execPath}" "%~dp0agy" %*\r\n`);

  const opened = [];
  const presented = [];
  const turns = [];
  const role = '星神\n' + '角色设定'.repeat(9_000);
  let localConfig = { provider: 'antigravity', speakReplies: true, antigravity: { command, model: 'test-model' } };
  const agent = createLocalAgent({
    getConfig: async () => localConfig,
    updateConfig: async edit => { localConfig = await edit(localConfig); },
    getPrompt: async () => role,
    parseReply: output => {
      turns.push(JSON.parse(output));
      return { speech: '收到', action: 'wave' };
    },
    presentReply: (speech, speak, effect) => { presented.push({ speech, speak, effect }); return true; },
    sessionPath: join(directory, 'sessions.json'),
    launchDirectory: directory,
    openTerminal: async (target, args) => opened.push({ command: target.command, args }),
  });
  assert.equal(await agent.commandReady(), true);
  await assert.rejects(agent.send('你好'), { code: 'AGENT_SESSION' });
  await assert.rejects(agent.bind('not-a-uuid'), { code: 'AGENT_SESSION' });
  await assert.rejects(agent.prepareObservation(), { code: 'AGENT_IMAGE_UNSUPPORTED' });
  await agent.openNewSession();
  assert.deepEqual(opened.pop(), { command, args: ['--model', 'test-model'] });
  assert.equal((await agent.status()).sessionId, null);

  const result = await agent.send('创建会话', { newSession: true });
  assert.equal(result.sessionId, id);
  assert.equal(result.bubbleQueued, true);
  assert.equal(result.spoken, true);
  const baseArgs = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--mode', 'default', '--model', 'test-model'];
  assert.deepEqual(turns.shift(), { args: baseArgs, event: 'user', message: '创建会话' });
  assert.deepEqual(presented, [{ speech: '收到', speak: true, effect: { speech: '收到', action: 'wave' } }]);
  const [entry] = (await agent.status()).sessionHistory;
  assert.equal(entry.canOpen, true);
  assert.equal(entry.title, '创建会话');
  await assert.rejects(agent.openSession(entry.ref, { bind: true }), { code: 'AGENT_SESSION' });
  assert.deepEqual(opened, []);
  await agent.openSession(entry.ref);
  assert.deepEqual(opened.pop(), { command, args: ['--conversation', id, '--model', 'test-model'] });

  assert.equal((await agent.bind(id.toUpperCase())).sessionId, id);
  assert.equal((await agent.send('继续聊')).sessionId, id);
  assert.deepEqual(turns.shift(), { args: [...baseArgs, '--conversation', id], event: 'user', message: '继续聊' });
  await assert.rejects(agent.send('CLI 错误'), { code: 'AGENT_FAILED', message: '需要登录' });
  await assert.rejects(agent.send('错误会话'), { code: 'AGENT_FAILED', message: /会话 ID/u });
  assert.equal((await agent.status()).sessionId, id);
  assert.equal(presented.length, 2);

  await writeFile(join(directory, 'second-session'), '');
  await agent.bind(otherId);
  const [second] = (await agent.status()).sessionHistory;
  await agent.restoreSession(entry.ref);
  await rm(join(directory, 'second-session'));
  const previousBindings = await readFile(join(directory, 'sessions.json'), 'utf8');
  await assert.rejects(agent.bind(otherId), { code: 'AGENT_SESSION', message: 'Session unavailable' });
  await assert.rejects(agent.restoreSession(second.ref), { code: 'AGENT_SESSION', message: 'Session unavailable' });
  await agent.openSession(second.ref);
  assert.deepEqual(opened.pop(), { command, args: ['--conversation', otherId, '--model', 'test-model'] });
  assert.equal((await agent.status()).sessionId, id);
  assert.equal(await readFile(join(directory, 'sessions.json'), 'utf8'), previousBindings);
});

test('binding the current Codex session uses its recorded working directory and keeps previous sessions as history', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'va-current-codex-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const otherId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const nextId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const project = join(folder, 'codex project');
  const transcripts = join(folder, 'sessions');
  await Promise.all([mkdir(project), mkdir(transcripts)]);
  const file = join(transcripts, id + '.jsonl');
  await writeFile(file, JSON.stringify({ type: 'session_meta', payload: { id, cwd: project } }) + '\nrest of transcript\n');
  const env = { CODEX_HOME: folder };
  const session = await readCodexSession(id.toUpperCase(), env);
  assert.deepEqual(session, { id, cwd: await realpath(project) });
  await assert.rejects(readCodexSession(otherId, env), { code: 'CODEX_THREAD_UNAVAILABLE' });
  await writeFile(file, JSON.stringify({ type: 'session_meta', payload: { id: otherId, cwd: project } }) + '\n');
  await assert.rejects(readCodexSession(id, env), { code: 'CODEX_THREAD_UNAVAILABLE' });

  let config = { provider: 'claude', speakReplies: true, allowMultipleSessions: true };
  let mode = 'off';
  const launch = () => createLocalAgent({
    getConfig: async () => config,
    updateConfig: async (edit, nextMode) => {
      config = await edit(config);
      mode = nextMode;
    },
    sessionPath: join(folder, 'bindings.json'),
    launchDirectory: folder,
  });
  const agent = launch();
  await agent.bind(otherId);
  assert.deepEqual(await agent.bindCodex(session),
    { provider: 'codex', sessionId: id, cwd: session.cwd, listeningCount: 1 });
  assert.equal(mode, 'local');
  const status = await agent.status();
  assert.equal(status.speakReplies, true);
  assert.deepEqual(status.sessionHistory.map(({ provider, id, active }) => [provider, id, active]), [
    ['codex', id, true], ['claude', otherId, false],
  ]);
  assert.equal((await agent.bindCodex({ id: nextId, cwd: session.cwd })).listeningCount, 1);
  const restarted = launch();
  const restored = await restarted.status();
  assert.equal(restored.sessionId, nextId);
  assert.equal(restored.listeningCount, 1);
  assert.deepEqual(restored.sessionHistory.filter(record => record.bound).map(record => record.id), [nextId]);
  await restarted.unbindSession(restored.sessionHistory.find(record => record.id === id).ref);
  const remaining = await restarted.status();
  assert.equal(remaining.sessionId, nextId);
  assert.deepEqual(remaining.sessionHistory.filter(record => record.bound).map(record => record.id), [nextId]);
});

test('binding history migrates old records and reopens the correct native session after restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-agent-history-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const sessionPath = join(directory, 'sessions.json');
  const codexCwd = await realpath(directory);
  const claudeCwd = join(codexCwd, "Claude's project");
  await mkdir(claudeCwd);
  const codexId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const claudeId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const legacyKey = createHash('sha256').update(JSON.stringify(['codex', codexCwd, 'codex', []])).digest('hex');
  await writeFile(sessionPath, JSON.stringify({ [legacyKey]: codexId }));
  let config = { provider: 'codex', allowMultipleSessions: true };
  const opened = [];
  const launch = (openCodex = async () => false) => createLocalAgent({
    getConfig: async () => config,
    updateConfig: async edit => { config = await edit(config); },
    getPrompt: async () => '共用 Prompt',
    sessionPath,
    launchDirectory: directory,
    openCodex,
    openTerminal: async (agent, args) => { opened.push([agent.command, agent.cwd, args]); },
  });
  const agent = launch();
  assert.equal((await agent.status()).sessionHistory[0].id, codexId);
  await agent.configure({ provider: 'claude', cwd: claudeCwd });
  await assert.rejects(agent.send('没有绑定'), { code: 'AGENT_SESSION' });
  await agent.bind(claudeId.toUpperCase());
  await agent.bind(null);
  await agent.bind(claudeId);

  const restarted = launch();
  const records = (await restarted.status()).sessionHistory;
  assert.deepEqual(records.map(record => [record.provider, record.id, record.cwd, record.active]), [
    ['claude', claudeId, claudeCwd, true], ['codex', codexId, codexCwd, false],
  ]);
  await restarted.openSession(records[1].ref);
  await restarted.openSession(records[0].ref);
  assert.deepEqual(opened, [
    ['codex', codexCwd, ['resume', '--config', 'developer_instructions="共用 Prompt"', codexId]],
    ['claude', claudeCwd, ['--resume', claudeId, '--append-system-prompt', '共用 Prompt']],
  ]);
  assert.equal(await launch(async id => id === codexId).openSession(records[1].ref), 'codex');
  assert.equal(opened.length, 2);
  assert.equal((await restarted.status()).sessionId, claudeId);
  assert.equal(records[1].bound, false);
  await restarted.unbindSession(records[1].ref);
  const unbound = await launch().status();
  assert.equal(unbound.sessionId, claudeId);
  assert.equal(unbound.sessionHistory.find(record => record.ref === records[1].ref).bound, false);
  const openedAndBound = launch(async id => {
    assert.equal(id, codexId);
    assert.equal(config.provider, 'claude');
    assert.equal(config.cwd, claudeCwd);
    return true;
  });
  assert.equal(await openedAndBound.openSession(records[1].ref, { bind: true }), 'codex');
  assert.equal((await openedAndBound.status()).sessionId, codexId);
  assert.equal(config.provider, 'codex');
  assert.equal(config.cwd, codexCwd);
  await assert.rejects(restarted.openSession('missing-record'), { code: 'AGENT_SESSION' });
});

test('opening and binding preserves the current session when a native launcher fails', async t => {
  for (const provider of ['claude', 'codex']) {
    await t.test(provider, async t => {
      const folder = await mkdtemp(join(tmpdir(), 'va-agent-open-failure-'));
      t.after(() => rm(folder, { recursive: true, force: true }));
      const sessionPath = join(folder, 'sessions.json');
      const target = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      const current = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      let config = { provider };
      const launchError = new ControlError('AGENT_LAUNCH', 'Agent command missing');
      const agent = createLocalAgent({
        getConfig: async () => config,
        updateConfig: async edit => { config = await edit(config); },
        getPrompt: async () => '共用 Prompt',
        sessionPath,
        launchDirectory: folder,
        openCodex: async () => false,
        openTerminal: async () => { throw launchError; },
      });
      await agent.bind(target);
      const record = (await agent.status()).sessionHistory.find(entry => entry.id === target);
      await agent.configure({ provider: 'claude' });
      await agent.bind(current);
      const savedConfig = config;
      const savedSessions = await readFile(sessionPath, 'utf8');

      await assert.rejects(agent.openSession(record.ref, { bind: true }), error => error === launchError);

      assert.deepEqual(config, savedConfig);
      assert.equal(await readFile(sessionPath, 'utf8'), savedSessions);
      const status = await agent.status();
      assert.equal(status.sessionId, current);
      assert.deepEqual(status.sessionHistory.filter(entry => entry.bound).map(entry => entry.id), [current]);
    });
  }
});

test('legacy multi-session preferences cannot reactivate a previous binding', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'va-binding-policy-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const first = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const second = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  let config = { provider: 'codex' };
  const removed = [];
  const launch = () => createLocalAgent({
    getConfig: async () => config,
    updateConfig: async edit => { config = await edit(config); },
    sessionPath: join(folder, 'bindings.json'),
    launchDirectory: folder,
    onReplySessionsRemoved: scopes => removed.push(...scopes),
  });
  const agent = launch();
  t.after(() => agent.monitorReplies(false));
  await agent.monitorReplies(true);
  assert.equal((await agent.status()).allowMultipleSessions, undefined);
  const bind = id => agent.bindCodex({ id, cwd: folder });
  await bind(first);
  const single = await bind(second);
  assert.equal(single.listeningCount, 1);
  assert.deepEqual(removed.splice(0), [`codex:${first}`]);
  config.allowMultipleSessions = true;
  assert.equal((await bind(first)).listeningCount, 1);
  const restarted = launch();
  const status = await restarted.status();
  assert.equal(status.sessionId, first);
  assert.equal(status.listeningCount, 1);
  assert.deepEqual(status.sessionHistory.map(record => [record.id, record.bound]), [[first, true], [second, false]]);
  assert.deepEqual(removed.splice(0), [`codex:${second}`]);
  assert.equal(status.allowMultipleSessions, undefined);
});

test('Claude creates a new conversation, keeps generated dialogue with the requested action, and resumes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-claude-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const script = join(directory, 'claude');
  const previous = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const created = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  await writeFile(script, `#!${process.execPath}\n` + [
    "const message = require('node:fs').readFileSync(0, 'utf8');",
    "const prompt = process.argv[process.argv.indexOf('--append-system-prompt') + 1];",
    "require('node:assert/strict').equal(prompt.includes('省去重复的工具调用'), message !== '失败');",
    "const resume = process.argv.indexOf('--resume');",
    `const id = resume < 0 ? '${created}' : process.argv[resume + 1];`,
    "const result = message === '挥手' ? '今天也来击个掌吧！' : '';",
    "console.log(JSON.stringify({ result, session_id: id, is_error: message === '失败' }));",
  ].join('\n'), { mode: 0o700 });
  const performed = [];
  const agent = createLocalAgent({
    getConfig: async () => ({ provider: 'claude', claude: { command: script }, speakReplies: true }),
    getPrompt: async () => '角色说明',
    parseReply: speech => ({ speech }),
    presentReply: (...args) => performed.push(args) > 0,
    sessionPath: join(directory, 'sessions.json'),
    launchDirectory: directory,
  });
  await agent.bind(previous);
  await assert.rejects(agent.send('失败', { newSession: true }), { code: 'AGENT_FAILED' });
  assert.equal((await agent.status()).sessionId, previous);
  const first = await agent.send('挥手', { newSession: true, requestedEffect: { action: 'wave' } });
  assert.equal(first.sessionId, created);
  assert.equal((await agent.status()).sessionHistory.length, 2);
  assert.deepEqual(performed[0], ['今天也来击个掌吧！', true, { speech: '今天也来击个掌吧！', action: 'wave' }, `claude:${created}`]);
  const second = await agent.send('点头', { requestedEffect: { action: 'nod' } });
  assert.equal(second.sessionId, created);
  assert.deepEqual(performed[1], ['', true, { speech: '', action: 'nod' }, `claude:${created}`]);
});

test('DeepSeek Harness binds a recorded session after desktop navigation succeeds', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-deepseek-open-'));
  const oldHome = process.env.DSH_HOME;
  process.env.DSH_HOME = directory;
  t.after(async () => {
    if (oldHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = oldHome;
    await rm(directory, { recursive: true, force: true });
  });
  const target = 'session-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const previous = 'session-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const folder = join(directory, 'sessions', 'project', target);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'session.v4.jsonl.zstd'), '');
  let config = { provider: 'deepseekharness' };
  let desktopReady = false;
  const agent = createLocalAgent({
    getConfig: async () => config,
    updateConfig: async edit => { config = await edit(config); },
    sessionPath: join(directory, 'bindings.json'),
    launchDirectory: directory,
    openDeepSeek: async () => true,
    openDeepSeekSession: async (id, launch) => {
      assert.equal(id, target);
      assert.equal((await agent.status()).sessionId, previous);
      assert.ok(await launch());
      if (!desktopReady) throw new Error('Desktop did not open the session');
    },
  });
  const saved = await agent.bind(target);
  const record = saved.sessionHistory[0];
  assert.equal(record.canOpen, true);
  await agent.bind(previous);
  await assert.rejects(agent.openSession(record.ref, { bind: true }), /Desktop did not open the session/);
  assert.equal((await agent.status()).sessionId, previous);
  desktopReady = true;
  assert.equal(await agent.openSession(record.ref, { bind: true }), 'deepseek');
  assert.equal((await agent.status()).sessionId, target);
  const archives = join(directory, 'storages', 'workspace.json');
  await mkdir(dirname(archives), { recursive: true });
  await writeFile(archives, JSON.stringify({ global: { archivedSessionIds: [target] } }));
  const archived = await agent.status();
  assert.equal(archived.sessionId, null);
  assert.deepEqual(archived.sessionHistory.map(record => record.id), [previous]);
  assert.equal(await agent.matchesDeepSeekSession(target), false);
  await assert.rejects(agent.voiceTarget(), { code: 'AGENT_SESSION' });
  await assert.rejects(agent.bind(target), { code: 'AGENT_SESSION_ARCHIVED' });
  await assert.rejects(agent.openSession(record.ref, { bind: true }), { code: 'AGENT_SESSION_ARCHIVED' });
  await assert.rejects(agent.restoreSession(record.ref), { code: 'AGENT_SESSION_ARCHIVED' });
  assert.deepEqual(await agent.clearSessions({ provider: 'deepseekharness' }), { removed: 2 });
  assert.equal(await readFile(join(folder, 'session.v4.jsonl.zstd'), 'utf8'), '');
});

test('OMP resumes the recorded transcript and removing VA records leaves native sessions intact', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-omp-open-'));
  const oldHome = process.env.OMP_CODING_AGENT_DIR;
  process.env.OMP_CODING_AGENT_DIR = directory;
  t.after(async () => {
    if (oldHome === undefined) delete process.env.OMP_CODING_AGENT_DIR;
    else process.env.OMP_CODING_AGENT_DIR = oldHome;
    await rm(directory, { recursive: true, force: true });
  });
  const id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const path = join(directory, 'sessions', 'project', `2026-11-23_${id}.jsonl`);
  const transcript = JSON.stringify({ type: 'title', title: 'OMP 会话' }) + '\n';
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, transcript);
  let config = { provider: 'omp' };
  const opened = [];
  const agent = createLocalAgent({
    getConfig: async () => config,
    updateConfig: async edit => { config = await edit(config); },
    getPrompt: async () => '角色 Prompt',
    sessionPath: join(directory, 'bindings.json'),
    launchDirectory: directory,
    openTerminal: async (agent, args) => opened.push([agent.provider, args]),
  });
  await agent.bind(id);
  const [record] = (await agent.status()).sessionHistory;
  assert.equal(record.title, 'OMP 会话');
  assert.equal(record.canOpen, true);
  await agent.configure({ provider: 'custom' });
  await agent.bind('custom-session');
  assert.equal(await agent.openSession(record.ref, { bind: true }), 'terminal');
  assert.deepEqual(opened, [['omp', ['--allow-home', '--append-system-prompt', '角色 Prompt', '--resume', path]]]);
  assert.deepEqual(await agent.clearSessions({ ref: record.ref }), { removed: 1 });
  const after = await agent.status();
  assert.equal(after.sessionId, null);
  assert.deepEqual(after.sessionHistory.map(entry => entry.provider), ['custom']);
  assert.equal(await readFile(path, 'utf8'), transcript);
});

test('Claude receives an image through stream JSON without writing to the bound chat', async t => {
  const root = await mkdtemp(join(tmpdir(), 'va-claude-observation-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const command = join(root, 'claude');
  const sessionId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  await writeFile(command, `#!${process.execPath}
    const assert = require('node:assert/strict');
    const args = process.argv.slice(2);
    assert.ok(args.includes('--no-session-persistence'));
    assert.ok(!args.includes('--resume'));
    assert.equal(args[args.indexOf('--input-format') + 1], 'stream-json');
    assert.equal(args[args.indexOf('--output-format') + 1], 'stream-json');
    assert.equal(args[args.indexOf('--append-system-prompt') + 1], '观察角色');
    assert.equal(args[args.indexOf('--model') + 1], 'vision-fixture');
    const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    assert.deepEqual(input.message.content, [
      { type: 'text', text: '概括主屏幕' },
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'Zml4dHVyZQ==' } },
    ]);
    console.log(JSON.stringify({ type: 'stream_event', event: 'fixture' }));
    console.log(JSON.stringify({ type: 'result', result: '{"activity":"阅读","speech":""}' }));
  `, { mode: 0o700 });
  const agent = createLocalAgent({
    getConfig: async () => ({ provider: 'claude', claude: { command } }),
    sessionPath: join(root, 'bindings.json'),
    launchDirectory: root,
  });
  await agent.bind(sessionId);
  const before = await readFile(join(root, 'bindings.json'), 'utf8');
  const observe = await agent.prepareObservation({ provider: 'claude', model: 'vision-fixture' });
  const reply = await observe({
    message: '概括主屏幕', prompt: '观察角色', frame: { mime: 'image/jpeg', data: 'Zml4dHVyZQ==' },
    signal: new AbortController().signal,
  });
  assert.deepEqual(JSON.parse(reply), { activity: '阅读', speech: '' });
  assert.equal(await readFile(join(root, 'bindings.json'), 'utf8'), before);
});

test('voice input uses the original local Agent binding and refuses to send to a replacement session', async t => {
  const root = await mkdtemp(join(tmpdir(), 'va-voice-binding-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const command = join(root, 'claude');
  const first = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const second = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  await writeFile(command, `#!${process.execPath}
    const assert = require('node:assert/strict');
    const input = require('node:fs').readFileSync(0, 'utf8');
    assert.equal(input, '语音输入');
    const id = process.argv[process.argv.indexOf('--resume') + 1];
    console.log(JSON.stringify({ result: input, session_id: id }));
  `, { mode: 0o700 });
  const displayed = [];
  const agent = createLocalAgent({
    getConfig: async () => ({ provider: 'claude', claude: { command }, speakReplies: true }),
    getPrompt: async () => '角色',
    parseReply: speech => ({ speech }),
    presentReply: (text, spoken) => displayed.push([text, spoken]) > 0,
    sessionPath: join(root, 'bindings.json'),
    launchDirectory: root,
  });
  await assert.rejects(agent.voiceTarget(), { code: 'AGENT_SESSION' });
  await agent.bind(first);
  const voiceTarget = await agent.voiceTarget();
  const previous = new AbortController();
  const stale = await agent.send('语音输入', { voiceTarget, narrationSignal: previous.signal,
    onDispatch: () => previous.abort() });
  assert.equal(stale.reply, '语音输入');
  assert.equal(stale.bubbleQueued, false);
  assert.equal(stale.spoken, false);
  assert.deepEqual(displayed, []);
  const reply = await agent.send('语音输入', { voiceTarget });
  assert.equal(reply.sessionId, first);
  assert.deepEqual(displayed, [['语音输入', true]]);
  await agent.bind(second);
  await assert.rejects(agent.send('语音输入', { voiceTarget }), { code: 'AGENT_SESSION_CHANGED' });
  assert.deepEqual(displayed, [['语音输入', true]]);
  assert.equal((await agent.status()).sessionId, second);
});

test('a fresh session opens the selected native Agent without sending a first message', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-agent-launch-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cwd = await realpath(directory);
  const calls = [];
  let config = { provider: 'codex' };
  let codexDesktop = true;
  let deepSeekDesktop = true;
  let terminalAvailable = true;
  const agent = createLocalAgent({
    getConfig: async () => config,
    getPrompt: async () => '角色 Prompt',
    sessionPath: join(directory, 'sessions.json'),
    launchDirectory: directory,
    openCodex: async (id, path) => { calls.push({ id, path }); return codexDesktop; },
    openDeepSeek: async command => { calls.push({ command }); return deepSeekDesktop; },
    openTerminal: async (target, args, options) => {
      if (!terminalAvailable) throw new Error('Terminal unavailable');
      calls.push({ provider: target.provider, cwd: target.cwd, args, options });
    },
  });
  const previous = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  await agent.bind(previous);
  assert.deepEqual(await agent.openNewSession(), { opened: true, application: 'codex', provider: 'codex' });
  assert.deepEqual(calls.shift(), { id: null, path: cwd });
  assert.equal((await agent.status()).sessionId, previous);

  codexDesktop = false;
  assert.equal((await agent.openNewSession()).application, 'terminal');
  assert.deepEqual(calls.shift(), { id: null, path: cwd });
  assert.deepEqual(calls.shift().args, ['--config', 'developer_instructions="角色 Prompt"']);

  config = { provider: 'claude', claude: { model: 'sonnet' } };
  await agent.bind(previous);
  terminalAvailable = false;
  await assert.rejects(agent.openNewSession(), /Terminal unavailable/);
  assert.equal((await agent.status()).sessionId, previous);
  terminalAvailable = true;
  const created = await agent.openNewSession();
  assert.match(created.sessionId, /^[0-9a-f-]{36}$/u);
  assert.deepEqual(calls.shift().args,
    ['--session-id', created.sessionId, '--append-system-prompt', '角色 Prompt', '--model', 'sonnet']);
  assert.equal((await agent.status()).sessionId, created.sessionId);

  config = { provider: 'omp' };
  assert.equal((await agent.openNewSession()).application, 'terminal');
  assert.deepEqual(calls.shift(), { provider: 'omp', cwd, args: ['--allow-home', '--append-system-prompt', '角色 Prompt'],
    options: { freshOmp: true } });

  config = { provider: 'deepseekharness' };
  assert.equal((await agent.openNewSession()).application, 'deepseek');
  assert.deepEqual(calls.shift(), { command: 'dsh' });
  deepSeekDesktop = false;
  await agent.openNewSession();
  assert.deepEqual(calls.shift(), { command: 'dsh' });
  assert.deepEqual(calls.shift().args, ['web']);
});

test('Codex writer lock is reported without modifying the session binding', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-codex-lock-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const script = join(directory, 'codex');
  await writeFile(script, `#!${process.execPath}\n` + [
    "const lines = require('node:readline').createInterface({ input: process.stdin });",
    "lines.on('line', line => {",
    '  const request = JSON.parse(line);',
    "  if (request.method === 'initialize') console.log(JSON.stringify({ id: request.id, result: {} }));",
    "  if (request.method === 'thread/resume') console.log(JSON.stringify({ id: request.id,",
    "    error: { message: 'thread ' + request.params.threadId + ' already has an active writer' } }));",
    '});',
  ].join('\n'), { mode: 0o700 });
  const agent = createLocalAgent({
    getConfig: async () => ({ provider: 'codex', codex: { command: script } }),
    getPrompt: async () => '角色说明',
    sessionPath: join(directory, 'sessions.json'),
    launchDirectory: directory,
  });
  await agent.bind(id);
  await assert.rejects(agent.send('继续聊'), { code: 'CODEX_SESSION_IN_USE' });
  const [record] = (await agent.status()).sessionHistory;
  await assert.rejects(agent.syncSessionRole(record.ref), { code: 'CODEX_SESSION_IN_USE' });
  assert.equal((await agent.status()).sessionId, id);
});

test('syncing an existing Codex session adds a developer instruction without sending a chat turn', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-codex-role-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const script = join(directory, 'codex');
  const seen = join(directory, 'injected.json');
  await writeFile(script, `#!${process.execPath}\n` + [
    "const lines = require('node:readline').createInterface({ input: process.stdin });",
    "const fs = require('node:fs');",
    "lines.on('line', line => {",
    '  const request = JSON.parse(line);',
    '  const reply = result => console.log(JSON.stringify({ id: request.id, result }));',
    "  if (request.method === 'initialize') reply({});",
    "  else if (request.method === 'thread/resume') reply({ thread: { id: request.params.threadId } });",
    "  else if (request.method === 'thread/inject_items') {",
    `    fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify(request.params)); reply({});`,
    "  } else if (request.method === 'turn/start') process.exit(2);",
    '});',
  ].join('\n'), { mode: 0o700 });
  const agent = createLocalAgent({
    getConfig: async () => ({ provider: 'codex', codex: { command: script } }),
    getPrompt: async () => '当前角色名是星神。默认称用户为你。',
    sessionPath: join(directory, 'sessions.json'),
    launchDirectory: directory,
  });
  await agent.bind(id);
  const [record] = (await agent.status()).sessionHistory;
  assert.deepEqual(await agent.syncSessionRole(record.ref), { synced: true, sessionId: id });
  const { threadId, items: [item] } = JSON.parse(await readFile(seen, 'utf8'));
  assert.equal(threadId, id);
  assert.equal(item.role, 'developer');
  assert.match(item.content[0].text, /当前角色名是星神。默认称用户为你。/u);
  assert.equal((await agent.status()).sessionId, id);
});

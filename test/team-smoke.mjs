import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import electron from 'electron';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createAgentVoice } from '../desktop/agent-voice.js';
import { createVoiceRouter } from '../desktop/voice-routing.js';
import { peerSpeaking } from '../desktop/team-speech.js';
import { request } from '../lib/control.js';

const fixture = fileURLToPath(new URL('./fixtures/profile-app.mjs', import.meta.url));
const cli = fileURLToPath(new URL('../bin/va.js', import.meta.url));

test('one host shares a session and directs two independent Electron avatars with separate replies', {timeout: 150000}, async t => {
  const base = await mkdtemp(join(tmpdir(), 'va-team-'));
  const env = { ...process.env, APPDATA: base, VA_START_CWD: base, CODEX_HOME: base, CLAUDE_CONFIG_DIR: base };
  delete env.ELECTRON_RUN_AS_NODE;
  const cleanup = [];
  t.after(async () => {
    await Promise.all(cleanup.map(close => close()));
    await rm(base, { recursive: true, force: true });
  });
  const roles = [];
  async function until(check, timeout = 15000, description = check) {
    const end = Date.now() + timeout;
    do {
      if (await check()) return;
      await wait(100);
    } while (Date.now() < end);
    throw Error('Unmet check: ' + description);
  }
  for (const provider of ['codex', 'claude', 'codex']) {
    const profile = provider + randomUUID().slice(0, 8);
    const id = randomUUID();
    const folder = join(base, provider === 'codex' ? 'sessions' : 'projects');
    await mkdir(folder, { recursive: true });
    const path = join(folder, id + '.jsonl');
    await writeFile(path, '');
    const run = async (...args) => JSON.parse((await promisify(execFile)(process.execPath,
      [cli, '--profile', profile, ...args, '--json'], { cwd: base, env, timeout: 6000 })).stdout);
    const child = spawn(electron, [fixture, base, '--va-hidden'], {
      env: { ...env, VA_PROFILE: profile, VA_START_CWD: roles.length ? parse(base).root : base },
      cwd: base, stdio: ['ignore', 'ignore', 'inherit'],
    });
    cleanup.push(async () => {
      if (child.exitCode !== null || child.signalCode) return;
      const closed = once(child, 'exit');
      await run('quit').catch(() => child.kill());
      const timeout = setTimeout(() => child.kill(), 4000);
      try { await closed; } finally { clearTimeout(timeout); }
    });
    const status = () => run('status');
    await until(async () => (await status().catch(() => null))?.state === 'ready');
    assert.equal((await status()).profile, profile);
    await run('config', 'set', 'agent', JSON.stringify({ mode: 'local', localAgent: {provider} }));
    await run('chat-bind', id);
    roles.push({ profile, id, status, run, append: data => appendFile(path, JSON.stringify(data) + '\n') });
  }
  const [a,b,c] = roles;
  for (const role of [a, b]) await role.run('config', 'set', 'desktop', '{"showAgentActivity":true}');
  const queue = join(base, 'VA Desktop', 'speech-queue');
  const microphones = [], heard = [];
  const listener = createAgentVoice({
    peerSpeaking: () => peerSpeaking(queue), onState() {}, send: async text => heard.push(text),
    launch() {
      const mic = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(), stdout: new PassThrough(), kill: t.mock.fn(),
      });
      microphones.push(mic);
      return mic;
    },
  });
  t.after(() => listener.stop());
  listener.start({ sessionId: 'listener' }, { wakeName: '小蝶' });
  await Promise.all([a.run('say', '第一位角色正在朗读。'), b.run('say', '第二位角色正在朗读。')]);
  await until(async () => !(await a.status()).speechPerformance && !(await b.status()).speechPerformance, 30000);
  const events = (await readFile(join(base, 'logs', 'va.log'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(events.filter(e => e.event === 'app.start').map(e => e.profile), roles.map(role => role.profile));
  const spoken = events.filter(e => e.event === 'speech.first_playback' ||
    (e.event === 'performance.completed' && e.source === 'manual'));
  assert.deepEqual(spoken.map(e => e.event), ['speech.first_playback', 'performance.completed',
    'speech.first_playback', 'performance.completed']);
  assert.equal(spoken[0].pid, spoken[1].pid);
  assert.notEqual(spoken[1].pid, spoken[2].pid);
  assert.equal(spoken[2].pid, spoken[3].pid);
  assert.deepEqual(await readdir(queue), []);
  assert.equal(microphones[0].kill.mock.callCount(), 1);
  await until(() => microphones.length > 1 && !microphones.at(-1).kill.mock.callCount());
  for (const mic of microphones.slice(0, -1)) {
    mic.stdout.write(JSON.stringify({ type: 'user-input', text: '小蝶，其他角色的回音' }) + '\n');
  }
  microphones.at(-1).stdout.write(JSON.stringify({ type: 'user-input', text: '小蝶，新的问题' }) + '\n');
  assert.deepEqual(heard, ['新的问题']);
  listener.stop();
  assert.match((await a.run('prompt')).prompt, new RegExp('va --profile ' + a.profile + ' act wave'));
  await a.run('config', 'set', 'voice', '{"wakeByName":true}');
  assert.equal((await b.run('config', 'get', 'voice')).wakeByName, false);
  const profiles = (await a.run('config', 'run', 'profile-list')).profiles;
  assert.deepEqual(profiles.filter(p => p.running && p.id !== 'default').map(p => p.id).sort(),
    roles.map(role => role.profile).sort());
  await a.append({type: 'event_msg', payload: {type: 'user_message'}});
  await a.append({type: 'response_item', payload: {type: 'function_call', name: 'exec_command', arguments: '{"cmd":"npm test"}'}});
  await b.append({type:'user', message: {role:'user',content:'demo'}});
  await b.append({type:'assistant', message: {role:'assistant',content:[{type:'tool_use',name:'AskUserQuestion'}]}});
  await until(async () => (await a.status()).agentActivity?.phase === 'testing');
  await until(async () => (await b.status()).agentActivity?.phase === 'waiting');
  await a.append({type: 'event_msg', payload: {type:'task_complete', turn_id:'a', last_agent_message:'Alpha result'}});
  await until(async () => (await a.status()).speech === 'Alpha result');
  assert.equal((await b.status()).speech, null);
  await b.append({type:'assistant', message: {role:'assistant', id:'b', stop_reason:'end_turn',content:[{type:'text',text:'Beta result'}]}});
  await until(async () => (await b.status()).speech === 'Beta result');
  assert.equal((await a.run('chat-status')).sessionId, a.id);
  assert.equal((await b.run('chat-status')).sessionId, b.id);
  const switchTeam = '现在关闭所有的超级飞侠，然后打开彩虹护卫队的所有人';
  const script = join(base, 'mock.mjs');
  await writeFile(script, `
    import { execFileSync } from 'node:child_process';
    import { readFileSync, writeFileSync } from 'node:fs';
    const { sessionId, message, prompt } = JSON.parse(readFileSync(0, 'utf8'));
    if (message.startsWith('[VA management @') && message.includes(${JSON.stringify(switchTeam)})) {
      process.stdout.write(JSON.stringify({ reply: 'Managed by ' + sessionId, sessionId }));
      process.exit(0);
    }
    if (message.includes('queue the cast')) {
      const turns = ${JSON.stringify([{ role: a.profile, text: 'I am Luna.' }, { role: b.profile, text: 'I am Ray.' }])};
      execFileSync(process.execPath, [${JSON.stringify(cli)}, '--profile', ${JSON.stringify(a.profile)}, 'config',
        'run', 'group-play', JSON.stringify({ mode: 'group', turns, speak: false }), '--json']);
      process.stdout.write(JSON.stringify({ reply: 'Introductions complete!', sessionId }));
      process.exit(0);
    }
    if (message.includes('wait to be interrupted')) {
      writeFileSync(${JSON.stringify(join(base, 'waiting'))}, 'started');
      await new Promise(resolve => setTimeout(resolve, 20000));
    }
    if (message.includes('assigned question') || message.includes('second task') || message.includes('react to Ray')) {
      const reply = message.includes('react to Ray')
        ? (prompt.includes('Resumed existing-child') ? 'Sam heard Ray in ' + sessionId : 'No context')
        : sessionId ? 'Resumed ' + sessionId : 'First turn';
      process.stdout.write(JSON.stringify({ reply, sessionId: sessionId ?? 'child-created' }));
      process.exit(0);
    }
    const reply = message.includes('How high') ? 'Still Ray' : message.includes('Hello') ? 'Voice from Ray' : prompt.includes('"turns"') ? JSON.stringify({turns:[
      { role: 'Ray', text: 'Meet me in the forest.', action: 'wave' },
      { role: 'Luna', text: 'I can see your lantern.', expression: 'smile' },
      ...(message.includes('剧场') ? [{ role: 'Ray', text: 'Follow me!' }] : []),
    ]}) : 'Direct reply';
    process.stdout.write(JSON.stringify({ reply, sessionId }));
  `);
  for (const role of roles) {
    await role.run('config', 'set', 'agent', JSON.stringify({ mode: 'local', localAgent: {
      provider: 'custom', speakReplies: false, custom: { command: process.execPath, args: [script] },
    } }));
    await role.run('chat-bind', 'test-' + role.profile);
  }
  await b.run('config', 'set', 'character', '{"name":"Ray"}');
  assert.doesNotMatch((await a.run('prompt')).prompt, /team assign/);
  assert.equal((await a.run('config', 'run', 'group-status')).members.length, 1);
  const client = new Client({ name: 'team-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath,
    args: [cli, '--profile', a.profile, 'mcp'], env, stderr: 'ignore' }));
  t.after(() => client.close());
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  const joined = await call('va_config_run', { operation: 'group-join', parameters: { id: b.profile } });
  assert.equal(joined.host, a.profile);
  assert.equal((await b.run('chat-status')).groupHost, a.profile);
  assert.equal((await b.run('chat-status')).integration.mode, 'off');
  assert.equal((await call('va_profile_list')).current, a.profile);
  assert.equal((await call('va_config_get', { profile: b.profile, section: 'agent' })).groupHost, a.profile);
  assert.equal((await call('va_doctor', { profile: b.profile })).target.host, a.profile);
  const concurrent = await Promise.all([a, b, c].map(({profile}) => call('va_status', { profile })));
  assert.deepEqual(concurrent.map(s => s.profile), roles.map(r => r.profile));
  assert.equal((await call('va_status')).profile, a.profile);
  assert.equal((await call('va_config_run', {profile:b.profile, operation:'profile-list', parameters:{}})).current, b.profile);
  const active = await call('va_profile_open', { id: b.profile, settings: false });
  assert.equal(active.id, b.profile);
  const peer = id => request({ type: 'status', voice: true }, id);
  const { voice, character } = await peer(b.profile);
  assert.equal(character, 'Ray');
  assert.ok(voice.session);
  const host = await peer(a.profile);
  assert.equal(voice.session, host.voice.session);
  const router = createVoiceRouter({
    profile: a.profile,
    list: async () => [
      { id: a.profile, name: host.character, running: true, voice: { ...host.voice, mic: true } },
      { id: b.profile, name: character, running: true, voice },
    ],
    send: (text, target, signal, shared, named, speak, actor) => request({ type: 'voice-turn', text, turn: randomUUID(),
      address: actor ?? { id: a.profile, name: host.character, session: voice.session, named } }, a.profile),
  });
  let input;
  const conversation = createAgentVoice({
    resolveAddress: router.resolve, send: router.forward, resumeDelay: 1, onState() {},
    launch: () => input = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), kill() { input = undefined; },
    }),
  });
  t.after(() => conversation.stop());
  conversation.start({ sharedSession: voice.session });
  for (const [text, speaker, expected] of [
    ['Ray, Hello', b, 'Voice from Ray'],
    ['Ray，' + switchTeam, a, 'Managed by test-' + a.profile],
    ['How high can you fly?', b, 'Still Ray'],
  ]) {
    await until(() => !!input);
    input.stdout.write(JSON.stringify({ type: 'user-input', text }) + '\n');
    await until(async () => (await speaker.status()).speech === expected, 15000, text + ' → ' + expected);
    assert.notEqual((await (speaker === a ? b : a).status()).speech, expected);
    await until(async () => !(await a.run('config', 'run', 'group-status')).active);
  }
  conversation.stop();
  await a.run('chat-bind', 'switched-session');
  assert.notEqual((await peer(b.profile)).voice.session, voice.session);
  assert.equal((await peer(b.profile)).voice.session, (await peer(a.profile)).voice.session);
  await a.run('config', 'set', 'character', '{"name":"Luna"}');
  const groupStatus = () => a.run('config', 'run', 'group-status');
  assert.deepEqual((await groupStatus()).members.map(m => m.name).sort(), ['Luna', 'Ray']);
  const details = await a.run('config', 'run', 'group-status', '{"details":true}');
  assert.ok(details.members.every(m => m.actions.includes('wave') && typeof m.persona === 'string'));
  const solo = await a.run('chat', 'Ray, Hello');
  assert.equal(solo.mode, 'solo');
  assert.deepEqual(solo.turns.map(turn => turn.role), [b.profile]);
  assert.equal(solo.sessionId, 'switched-session');
  await until(async () => (await b.status()).speech === 'Voice from Ray');
  await a.run('config', 'run', 'group-stop');
  const chat = await a.run('chat', '你们觉得去哪里玩？', '--speak');
  assert.equal(chat.mode, 'group');
  assert.deepEqual(chat.turns.map(line => line.role), [b.profile, a.profile]);
  await until(async () => (await b.status()).speech === 'Meet me in the forest.');
  await until(async () => (await a.status()).speech === 'I can see your lantern.');
  await until(async () => !(await groupStatus()).active);
  const playbackLog = async () => (await readFile(join(base, 'logs', 'va.log'), 'utf8')).trim().split('\n').slice(events.length)
    .map(line => JSON.parse(line)).filter(e => e.event === 'speech.first_playback');
  const playback = await playbackLog();
  assert.equal(playback.length, 2);
  assert.notEqual(playback[0].pid, playback[1].pid);
  const queued = await a.run('chat', 'queue the cast', '--speak');
  assert.equal(queued.reply, 'Introductions complete!');
  assert.equal(queued.bubbleQueued, false, 'the host must not narrate a tool summary over the cast');
  await until(async () => (await b.status()).speech === 'I am Ray.');
  await until(async () => !(await groupStatus()).active);
  assert.equal((await a.run('chat', 'next question')).bubbleQueued, true);
  await until(async () => (await a.status()).speech === 'Direct reply');
  for (const message of ['那每一个成员都介绍一下吧。', '重新介绍一下吧']) {
    const intro = await a.run('chat', message, '--speak');
    assert.deepEqual(intro.turns.map(turn => turn.role), [a.profile, b.profile]);
    await until(async () => !(await groupStatus()).active, 30000);
  }
  const [ray, luna] = playback.map(entry => entry.pid);
  assert.deepEqual((await playbackLog()).slice(2).map(entry => entry.pid), [luna, ray, luna, ray]);
  const scene = await a.run('chat', '剧场，演一个森林探险的故事');
  assert.equal(scene.mode, 'theater');
  assert.equal(scene.turns.length, 3);
  await until(async () => (await b.status()).speech === 'Meet me in the forest.');
  assert.ok((await b.run('config', 'run', 'group-stop')).stopped);
  await until(async () => !(await groupStatus()).active);
  assert.equal((await b.status()).speech, null);
  const scripted = await a.run('config', 'run', 'group-play', JSON.stringify({
    mode: 'theater', turns: [{ role: a.profile, text: 'Where are you?' }, { role: b.profile, text: 'Over here!' }],
  }));
  assert.deepEqual(scripted.turns.map(line => line.role), [a.profile, b.profile]);
  await until(async () => (await a.status()).speech === 'Where are you?');
  await b.run('config', 'run', 'group-stop');
  const assign = agent => a.run('config', 'run', 'group-assign', JSON.stringify({ id: b.profile, agent }));
  const direct = instruction => a.run('config', 'run', 'group-direct', JSON.stringify({
    orders: [{ role: b.profile, instruction }], speak: false,
  }));
  await assert.rejects(assign({ provider: 'custom', sessionId: 'switched-session' }));
  assert.equal((await assign({ provider: 'custom', newSession: true })).agent.pending, true);
  assert.equal((await call('va_config_get', {profile:b.profile, section:'agent'})).groupAgent.pending, true);
  assert.equal((await direct('assigned question')).turns[0].text, 'First turn');
  await until(async () => (await b.status()).speech === 'First turn');
  await a.run('config', 'run', 'group-stop');
  assert.equal((await groupStatus()).members.find(m => m.id === b.profile).agent.sessionId, 'child-created');
  const managed = await a.run('chat', 'Ray，' + switchTeam);
  assert.equal(managed.reply, 'Managed by switched-session');
  assert.equal((await groupStatus()).active, undefined);
  assert.equal((await a.run('chat', 'Ray, second task')).turns[0].text, 'Resumed child-created');
  await a.run('config', 'run', 'group-stop');
  await assign({ provider: 'custom', sessionId: 'existing-child' });
  assert.equal((await direct('second task')).turns[0].text, 'Resumed existing-child');
  await until(async () => (await b.status()).speech === 'Resumed existing-child');
  await a.run('config', 'run', 'group-stop');
  assert.equal((await a.run('chat-status')).sessionId, 'switched-session');
  const originalName = (await call('va_config_get', { profile: c.profile, section: 'character' })).name;
  assert.notEqual(originalName, 'Sam');
  await call('va_config_set', { profile: c.profile, section: 'character', patch: { name: 'Sam' } });
  assert.equal((await call('va_config_get', { profile: c.profile, section: 'character' })).name, 'Sam');
  assert.equal((await call('va_config_get', { section: 'character' })).name, 'Luna');
  const assignSam = sessionId => a.run('config', 'run', 'group-assign', JSON.stringify({
    id: c.profile, agent: { provider: 'custom', sessionId }, avatar: { id: 'va-cover' },
  }));
  await assert.rejects(assignSam('existing-child'));
  await call('va_group_assign', { profile:a.profile, id:c.profile, agent:{provider:'custom',sessionId:'sam-session'}, avatar:{id:'va-cover'} });
  const config = await call('va_config_get', { profile:c.profile, section:'agent' });
  assert.equal(config.groupAgent.sessionId, 'sam-session');
  assert.equal(config.groupHost, a.profile);
  assert.equal((await call('va_doctor', {profile:c.profile})).target.sessionId, 'sam-session');
  const roster = await call('va_group_status', { details: true });
  assert.equal(roster.members.find(m => m.id === c.profile).host, a.profile);
  const directed = await call('va_group_direct', {
    orders: [{ role: b.profile, instruction: 'second task' }, { role: c.profile, instruction: 'react to Ray' }],
  });
  assert.deepEqual(directed.turns.map(turn => turn.text), ['Resumed existing-child', 'Sam heard Ray in sam-session']);
  await until(async () => (await b.status()).speech === 'Resumed existing-child');
  await until(async () => (await c.status()).speech === 'Sam heard Ray in sam-session');
  await until(async () => !(await groupStatus()).active);
  const lastPlayback = (await readFile(join(base, 'logs', 'va.log'), 'utf8')).trim().split('\n')
    .map(line => JSON.parse(line)).filter(e => e.event === 'speech.first_playback').slice(-2);
  assert.notEqual(lastPlayback[0].pid, lastPlayback[1].pid);
  const pending = client.callTool({ name: 'va_group_direct', arguments: {
    orders: [{ role: a.profile, text: 'I will start speaking while the others are still writing their lines.' },
      { role: b.profile, instruction: 'second task' }, { role: c.profile, instruction: 'wait to be interrupted' }],
  } });
  await until(async () => (await readdir(base)).includes('waiting') && (await a.status()).speech?.startsWith('I will start'));
  assert.equal((await groupStatus()).active.turn, 1);
  assert.equal((await b.run('config', 'run', 'group-stop')).stopped, true);
  assert.equal((await pending).isError, true);
  await until(async () => !(await groupStatus()).active);
  for (const role of roles) assert.equal((await role.status()).speech, null);
  assert.deepEqual(await readdir(queue), []);
  await call('va_group_leave', { id:c.profile });
  await a.run('config', 'run', 'group-leave', JSON.stringify({ id: b.profile }));
  assert.equal((await b.run('chat-status')).groupHost, undefined);
  assert.equal((await b.run('chat-status')).integration.mode, 'off');
  assert.deepEqual((await groupStatus()).members.map(m => m.name), ['Luna']);
  await b.run('integration', 'local');
  assert.equal((await b.run('chat-status')).sessionId, 'test-' + b.profile);
});

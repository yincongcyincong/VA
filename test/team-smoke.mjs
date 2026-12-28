import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import electron from 'electron';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createAgentVoice } from '../desktop/agent-voice.js';
import { peerSpeaking } from '../desktop/team-speech.js';
import { request } from '../lib/control.js';

const fixture = fileURLToPath(new URL('./fixtures/profile-app.mjs', import.meta.url));
const cli = fileURLToPath(new URL('../bin/va.js', import.meta.url));

test('two Electron profiles keep separate native sessions, work stages and reply bubbles', {timeout: 75000}, async t => {
  const base = await mkdtemp(join(tmpdir(), 'va-team-'));
  const env = { ...process.env, APPDATA: base, VA_START_CWD: base, CODEX_HOME: base, CLAUDE_CONFIG_DIR: base };
  delete env.ELECTRON_RUN_AS_NODE;
  const cleanup = [];
  t.after(async () => {
    await Promise.all(cleanup.map(close => close()));
    await rm(base, { recursive: true, force: true });
  });
  const roles = [];
  async function until(check) {
    const end = Date.now() + 15000;
    do {
      if (await check()) return;
      await wait(100);
    } while (Date.now() < end);
    throw Error('Unmet check: ' + check);
  }
  for (const provider of ['codex', 'claude']) {
    const profile = provider + randomUUID().slice(0, 8);
    const id = randomUUID();
    const folder = join(base, provider === 'codex' ? 'sessions' : 'projects');
    await mkdir(folder);
    const path = join(folder, id + '.jsonl');
    await writeFile(path, '');
    const run = async (...args) => JSON.parse((await promisify(execFile)(process.execPath,
      [cli, '--profile', profile, ...args, '--json'], { cwd: base, env, timeout: 6000 })).stdout);
    const child = spawn(electron, [fixture, base, '--va-hidden'], {
      env: { ...env, VA_PROFILE: profile }, cwd: base, stdio: ['ignore', 'ignore', 'inherit'],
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
  const [a,b] = roles;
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
  await until(async () => !(await a.status()).speechPerformance && !(await b.status()).speechPerformance);
  const events = (await readFile(join(base, 'logs', 'va.log'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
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
  const script = join(base, 'mock.mjs');
  await writeFile(script, `
    import { readFileSync } from 'node:fs';
    const { sessionId, message } = JSON.parse(readFileSync(0, 'utf8'));
    const reply = message.startsWith('[VA voice @') ? 'Voice from Ray' :
      message.includes('Worker reply') ? 'Lead summary' : message.includes('review plan') ? 'Worker reply' : 'Direct reply';
    process.stdout.write(JSON.stringify({ reply, sessionId }));
  `);
  for (const role of roles) {
    await role.run('config', 'set', 'agent', JSON.stringify({ mode: 'local', localAgent: {
      provider: 'custom', speakReplies: false, custom: { command: process.execPath, args: [script] },
    } }));
    await role.run('chat-bind', 'test-' + role.profile);
    await role.run('config', 'set', 'desktop', '{"teamEnabled":true}');
  }
  const roster = await a.run('team', 'list');
  assert.ok(roster.members.find(item => item.id === b.profile)?.ready);
  assert.match((await a.run('prompt')).prompt, /team assign/);
  const { task } = await a.run('team', 'assign', 'plan', b.profile, 'review plan');
  assert.equal(task.state, 'running');
  const progress = async id => (await a.run('team', 'status', id)).task;
  await until(async () => (await progress(task.id)).state !== 'running');
  assert.deepEqual((await progress(task.id)).steps.map(step => step.reply), ['Worker reply', 'Lead summary']);
  const direct = await a.run('chat', '问问' + b.profile + '，进展如何');
  await until(async () => (await progress(direct.task.id)).state !== 'running');
  assert.equal((await progress(direct.task.id)).steps[0].reply, 'Direct reply');
  const client = new Client({ name: 'team-test', version: '1.0.0' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: [cli, '--profile', a.profile, 'mcp'], env, stderr: 'ignore' }));
    const call = async (name, args) => {
      const result = await client.callTool({ name, arguments: args });
      assert.ok(!result.isError, result.content[0].text);
      return JSON.parse(result.content[0].text);
    };
    assert.equal((await call('va_team_list', {})).current, a.profile);
    const mcp = await call('va_team_start', { mode: 'discuss', message: 'review plan', members: [{id: b.profile}], collect: true });
    await until(async () => (await call('va_team_status', {id: mcp.task.id})).task.state !== 'running');
    const result = (await call('va_team_status', {})).task;
    assert.equal(result.steps.length, 1);
    assert.equal(result.steps[0].reply, 'Worker reply');
  } finally { await client.close(); }
  await b.run('config', 'set', 'desktop', '{"teamEnabled":false}');
  assert.equal((await a.run('team', 'list')).members.find(item => item.id === b.profile).ready, false);
  await b.run('config', 'set', 'character', '{"name":"Ray"}');
  await b.run('chat-bind', 'test-' + a.profile);
  const peer = id => request({ type: 'status', voice: true }, id);
  const { voice, character } = await peer(b.profile);
  assert.equal(character, 'Ray');
  assert.ok(voice.session);
  assert.equal(voice.session, (await peer(a.profile)).voice.session);
  const address = { id: b.profile, name: character, session: voice.session };
  await request({ type: 'voice-turn', address, turn: randomUUID(), text: 'Hello' }, b.profile);
  await until(async () => (await b.status()).speech === 'Voice from Ray');
  assert.notEqual((await a.status()).speech, 'Voice from Ray');
});

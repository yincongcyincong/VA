import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, rm, appendFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createActivities, eventPhase } from '../desktop/agent-activity.js';
import { createProfiles, initialPosition, profileDirectory, profilePrompt } from '../desktop/profiles.js';
import { profileId, ControlError } from '../lib/control.js';
import { matchWakeName } from '../desktop/wake-name.js';
import { createSessionReplies } from '../desktop/session-replies.js';
import { parseConfigCommand } from '../lib/configuration.js';

test('profiles keep the original config location, isolate new roles and qualify commands', async t => {
  const base = await mkdtemp(join(tmpdir(), 'va-profiles-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  assert.equal(profileDirectory(base, 'default'), base);
  for (const bad of ['', '../', '.', 'a/../b', 'a\\x', 'a b', 'x'.repeat(25), '--help', 'a;ls']) {
    assert.throws(() => profileId(bad), { code: 'INVALID_PROFILE' });
  }
  const secondary = profileDirectory(base, 'Moon');
  assert.equal(secondary, join(base, 'profiles', 'role-moon'));
  const calls = [];
  const manage = createProfiles({ base, current: 'default',
    send: async ({ type }, profile) => {
      calls.push([type, profile]);
      if (profile === 'moon' && type === 'status') throw new ControlError('NOT_RUNNING');
      return { character: 'VA' };
    },
    start: async ({ profile }) => { calls.push(['launch', profile]); await mkdir(secondary, { recursive: true }); },
  });
  await Promise.all(['moon', 'Moon'].map(id => manage('profile-open', { id })));
  assert.deepEqual(calls, [['launch', 'moon'], ['settings', 'moon']]);
  assert.deepEqual((await manage('profile-list')).profiles.map(p => [p.id, p.running]), [['default', true], ['moon', false]]);
  await assert.rejects(manage('profile-close', { id: 'default' }), { code: 'INVALID_PROFILE' });
  await manage('profile-close', { id: 'Moon' });
  assert.deepEqual(calls.at(-1), ['quit', 'moon']);
  const prompt = '示例 ' + String.fromCharCode(96) + 'va act wave' + String.fromCharCode(96) + ' 或 ./bin/va.js actions';
  assert.match(profilePrompt(prompt, 'moon'), /va --profile moon act wave.*va.js --profile moon actions/);
  assert.equal(profilePrompt(prompt, 'default'), prompt);
});

test('initial positions use free space on the selected display, including negative coordinates', () => {
  const area = { x: -1300, width: 1300 };
  const bounds = { x: -320, y: 90, width: 300 };
  const next = initialPosition(area, bounds, [bounds]);
  assert.ok(next.x < bounds.x && next.x >= area.x);
  const third = initialPosition(area, bounds, [bounds, { ...bounds, ...next }]);
  assert.ok(Math.abs(next.x - third.x) >= 200);
  assert.deepEqual(initialPosition(area, bounds, []), { x: -320, y: 90 });
});

test('activity and wake options are validated by the CLI and MCP config schema', () => {
  for (const [target, field] of [['desktop','showAgentActivity'], ['desktop','quietInMeetings'], ['desktop','quietWhileFocused'],
    ['desktop','announceWaiting'], ['desktop','mergeAnnouncements'], ['desktop','outcomeFirst'], ['voice','wakeByName']]) {
    const parse = value => parseConfigCommand({ operation: 'set', target, value: { [field]: value } });
    assert.equal(parse(true).value[field], true);
    assert.throws(() => parse('true'));
  }
});

test('a single Mandarin homophone can wake a multi-character name, but a different name or tone cannot', () => {
  for (const prefix of ['小蝶', '小碟', '晓蝶', '小 叠', '你好，小谍']) {
    assert.equal(matchWakeName(prefix + '，帮我看看今天的天气', '小蝶'), '帮我看看今天的天气');
  }
  for (const prefix of ['小杰', '小爹', '小年', '晓碟', '刚才小蝶', '小']) {
    assert.equal(matchWakeName(prefix + '，帮我看看今天的天气', '小蝶'), undefined);
  }
  assert.equal(matchWakeName('碟，查天气', '蝶'), undefined);
  assert.equal(matchWakeName('小碟', '小蝶'), '');
});

test('wake names match prefixes, ignore punctuation and reject incidental mentions', () => {
  assert.equal(matchWakeName('嘿，星 神！请看这里', '星神'), '请看这里');
  assert.equal(matchWakeName('Hey, C o d e x, run tests', 'Codex'), 'run tests');
  assert.equal(matchWakeName('Hey, Cody', 'Cody'), '');
  assert.equal(matchWakeName('coding', 'Cod'), undefined);
  assert.equal(matchWakeName('刚才星神说什么', '星神'), undefined);
  assert.equal(matchWakeName('你好，星神', '星神'), '');
});

test('tools, failures and confirmation are mapped without exposing tool arguments', () => {
  const tool = (name, cmd) => eventPhase('codex', { type: 'response_item', payload: {
    type: 'function_call', name, arguments: JSON.stringify({ cmd }),
  } });
  assert.equal(tool('exec_command', 'npm test'), 'testing');
  assert.equal(tool('exec_command', 'cat private.txt'), 'reading');
  assert.equal(tool('apply_patch'), 'editing');
  assert.equal(tool('request_user_input'), 'waiting');
  assert.equal(eventPhase('claude', { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'AskUserQuestion' }] } }), 'waiting');
  assert.equal(eventPhase('claude', { type: 'assistant', isSidechain: true, message: { stop_reason: 'end_turn' } }), undefined);
  assert.equal(eventPhase('deepseekharness', { type: 'turn/end', data: { reason: { kind: 'failed' } } }), 'failed');
  assert.equal(eventPhase('omp', { type: 'message', message: { role: 'assistant', stopReason: 'stop' } }), 'completed');
});

test('waiting has priority across bound sessions and expires or clears on unbind', () => {
  const timers = [];
  const activities = createActivities(() => {}, { timeout: (fn, ms) => timers.push({ fn, ms }), cancel: () => {} });
  activities.accept('waiting', { scope: 'one', ref: 'ref-1' });
  activities.accept('testing', { scope: 'two' });
  assert.equal(activities.current().ref, 'ref-1');
  activities.remove(['one']);
  assert.equal(activities.current().phase, 'testing');
  activities.accept('completed', { scope: 'two' });
  assert.equal(timers.at(-1).ms, 8000);
  timers.at(-1).fn();
  assert.equal(activities.current(), undefined);
});

test('watchers report live stages for the intended session, skipping old and binding replies', async t => {
  const root = await mkdtemp(join(tmpdir(), 'va-activity-'));
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const path = join(root, 'sessions', id + '.jsonl');
  const seen = [], replies = [];
  const log = payload => JSON.stringify({ type: 'event_msg', payload }) + '\n';
  const monitor = createSessionReplies({ interval: 15, env: { CODEX_HOME: root },
    onActivity: (phase, state) => seen.push([phase, state.ref]), present: value => replies.push(value) });
  t.after(async () => { await monitor.select(); await rm(root, { recursive: true, force: true }); });
  await mkdir(join(root, 'sessions'));
  await writeFile(path, log({ type: 'task_started' }));
  await monitor.select([{ id, provider: 'codex', ref: 'demo' }]);
  await monitor.muteBindingTurn('codex', id, 'prior');
  await appendFile(path, log({ type: 'task_complete', turn_id: 'prior', last_agent_message: 'old' }));
  await delay(70);
  assert.deepEqual(seen, []);
  for (const [type, phase] of [['user_message','thinking'], ['exec_approval_request','waiting'], ['task_complete','completed']]) {
    await appendFile(path, log({ type, turn_id: 'new', last_agent_message: 'done' }));
    for (let i = 0; i < 100 && !seen.length; i++) await delay(20);
    assert.deepEqual(seen.shift(), [phase, 'demo']);
  }
  assert.deepEqual(replies, ['done']);
});

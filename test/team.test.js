import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createTeam, parseTeamMessage } from '../desktop/team.js';
import { markSpeaking, peerSpeaking, speechTurn } from '../desktop/team-speech.js';
import { ControlError } from '../lib/control.js';

const direct = { mode: 'send', members: [{ id: '银月' }], message: '你好' };

function setup(reply, options = {}) {
  const roles = {};
  const calls = [];
  const targets = {};
  const aborted = [];
  const blocked = new Set();
  const commands = [];
  const request = async (command, id) => {
    if (command.type === 'team-abort') return roles[id].stopTurn(command.turn, command.from);
    commands.push(command);
    options.before?.(id, targets);
    return roles[id].receive(command);
  };
  const list = async () => Promise.all(Object.keys(roles).map(async id => ({
    id, name: { lead: '紫灵', moon: '银月', rain: '宋玉' }[id], team: await roles[id].peer(),
  })));
  for (const profile of ['lead', 'moon', 'rain']) {
    targets[profile] = { provider: 'custom', sessionId: profile, key: profile };
    roles[profile] = createTeam({
      profile, enabled: () => !blocked.has(profile), language: () => 'zh-CN',
      getTarget: async () => targets[profile], cancel: turn => aborted.push(turn),
      list, request,
      send: async (message, target) => {
        assert.deepEqual(target, targets[profile]);
        calls.push([profile, message]);
        return { reply: reply ? await reply(profile, message) : '来自 ' + profile };
      },
    });
  }
  const finish = async () => {
    for (let i = 0; i < 100 && roles.lead.active; i++) await delay(5);
    assert.equal(roles.lead.active, false);
    return roles.lead.status().task;
  };
  return { ...roles, calls, aborted, blocked, targets, commands, finish };
}

test('team only routes explicit instructions and supports Chinese and English names', () => {
  assert.deepEqual(parseTeamMessage('问问银月，你好。'), direct);
  assert.equal(parseTeamMessage('ask Moon what changed?').members[0].id, 'Moon');
  assert.equal(parseTeamMessage('discuss with moon, rain: plan').members.length, 2);
  assert.equal(parseTeamMessage('银月正在审查代码'), undefined);
  assert.equal(parseTeamMessage('紫灵，帮我实现登录，让银月负责审查', '紫灵').leadTask, '帮我实现登录');
  assert.equal(parseTeamMessage('Assign review to Luna, testing to Ray').members[1].task, 'testing');
  assert.equal(parseTeamMessage('不要让银月负责发布'), undefined);
  assert.equal(parseTeamMessage('如果出错，让银月负责回滚'), undefined);
  assert.equal(parseTeamMessage('如何让银月和宋玉一起讨论方案'), undefined);
});

test('leader finishes first, workers run concurrently with its report, then leader summarizes once', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { lead, calls, finish } = setup(async profile => {
    if (profile !== 'lead') await gate;
    return '来自 ' + profile;
  });
  const spec = parseTeamMessage('帮我实现一个登录功能，让银月负责 Review，宋玉负责测试');
  const result = await lead.start(spec);
  assert.equal(result.task.state, 'running');
  await delay(5);
  assert.deepEqual(calls.map(([id]) => id), ['lead', 'moon', 'rain']);
  assert.match(calls[1][1], /Review.*\n队友发言：\nlead · 来自 lead/);
  assert.doesNotMatch(calls[2][1], /Review/);
  await assert.rejects(lead.start(direct), { code: 'TEAM_BUSY' });
  release();
  const task = await finish();
  assert.equal(task.state, 'completed');
  assert.deepEqual(task.steps.map(s => s.phase), ['lead', 'assign', 'assign', 'summary']);
  assert.match(calls[3][1], /moon \(Review\) · 来自 moon\nrain \(测试\) · 来自 rain/);
  assert.equal(lead.status(result.task.id).task.steps.length, 4);
});

test('discussion passes earlier positions, collect mode never re-enters the caller', async () => {
  const { lead, finish, calls } = setup(() => '问问宋玉，你好' + '很长的答复'.repeat(1100));
  await lead.start({ ...parseTeamMessage('让银月和宋玉一起讨论：怎么测试'), collect: true });
  assert.equal((await finish()).state, 'completed');
  assert.equal(calls.length, 2);
  assert.match(calls[1][1], /moon · 问问宋玉/);
  assert.ok(calls[1][1].length <= 2200);
});

test('direct message stays private, blocks repeated turns and clears history on reset', async () => {
  const { lead, moon, calls, finish, commands } = setup();
  await lead.start(direct);
  assert.equal((await finish()).steps[0].reply, '来自 moon');
  assert.equal(calls.length, 1);
  await assert.rejects(moon.receive(commands[0]), { code: 'TEAM_DUPLICATE' });
  lead.reset();
  assert.equal(lead.status().task, null);
});

test('invalid assignments, disabled, duplicate or changed sessions fail before delivery', async () => {
  const { lead, calls, blocked, targets } = setup();
  await assert.rejects(lead.start({ ...direct, mode: 'assign' }), { code: 'CONFIG_VALUE' });
  await assert.rejects(lead.start(direct, { key: 'old' }), { code: 'AGENT_SESSION_CHANGED' });
  await assert.rejects(lead.start({ ...direct, members: [{id:'紫灵'}] }), { code: 'TEAM_DUPLICATE' });
  blocked.add('moon');
  await assert.rejects(lead.start(direct), { code: 'TEAM_OFFLINE' });
  blocked.clear();
  targets.moon.sessionId = 'lead';
  await assert.rejects(lead.start(direct), { code: 'TEAM_DUPLICATE' });
  blocked.add('lead');
  await assert.rejects(lead.start(direct), { code: 'TEAM_OFF' });
  assert.equal(calls.length, 0);
  const changed = setup(undefined, { before: (id, map) => { map[id].sessionId = 'new'; } });
  await changed.lead.start(direct);
  assert.equal((await changed.finish()).steps[0].error, 'AGENT_SESSION_CHANGED');
  assert.equal(changed.calls.length, 0);
});

test('failed leader stops fanout and one failed reviewer still produces a partial summary', async () => {
  const { lead, finish, calls } = setup(id => {
    if (id === 'rain') throw new ControlError('AGENT_TIMEOUT', 'private details');
    return 'done';
  });
  await lead.start(parseTeamMessage('让银月负责审查，宋玉负责测试'));
  assert.equal((await finish()).state, 'partial');
  assert.match(calls.at(-1)[1], /AGENT_TIMEOUT/);
  assert.doesNotMatch(calls.at(-1)[1], /private details/);
  const failed = setup(() => { throw Error('test'); });
  await failed.lead.start(parseTeamMessage('实现登录，让银月负责审查'));
  assert.equal((await failed.finish()).state, 'failed');
  assert.equal(failed.calls.length, 1);
});

test('cancel targets only pending turns and prevents follow-up discussion', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { lead, finish, calls, aborted, commands } = setup(() => gate);
  const { task } = await lead.start(parseTeamMessage('让银月和宋玉一起讨论：怎么测试'));
  await delay(5);
  assert.equal(lead.stop('other').canceled, false);
  assert.equal(lead.stop(task.id).canceled, true);
  release('late');
  assert.equal((await finish()).state, 'canceled');
  assert.deepEqual(aborted, [commands[0].turn]);
  assert.equal(calls.length, 1);
});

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

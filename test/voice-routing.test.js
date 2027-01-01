import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { createAgentVoice } from '../desktop/agent-voice.js';
import { createWindowsAgentVoice } from '../desktop/windows-agent-voice.js';
import { addressVoice, createVoiceRouter, voiceMessage, voiceSession } from '../desktop/voice-routing.js';
import { groupIntent, groupStopRequest } from '../desktop/group-chat.js';

const target = { provider: 'deepseekharness', sessionId: 'session-test', key: 'a' };
const session = voiceSession(target);
const member = (id, name, mic = false, scope = session) =>
  ({ id, name, running: true, voice: { session: scope, mic, requireName: false } });
const peers = [member('default', '小蝶', true), member('sheep', '零羚羊')];

test('voice addresses match the longest spoken name, not mentions, and respect session boundaries', () => {
  const list = [...peers, member('short', '零羚'), member('dog', '警长', false, 'other')];
  const resolve = (text, wake = false, prior) => addressVoice(text, list, 'default', session, prior, wake);
  const sheep = resolve('嘿，羚羚羊，我想听故事', true);
  assert.equal(sheep.address.id, 'sheep');
  assert.equal(sheep.text, '我想听故事');
  assert.equal(resolve('小蝶你呢', true, sheep.address).address.id, 'default');
  assert.equal(resolve('我喜欢羚羚羊').address.id, 'default');
  assert.ok(resolve('我喜欢羚羚羊', true).ignore);
  assert.throws(() => resolve('警长，过来'), { code: 'VOICE_ROUTE' });
  assert.throws(() => resolve('你好', false, { id: 'closed' }), { code: 'VOICE_ROUTE' });
  assert.throws(() => addressVoice('小蝶', [...peers, member('dup','小蝶')], 'default', session), { code: 'VOICE_ROUTE' });
  assert.notEqual(session, voiceSession({ ...target, provider: 'codex' }));
  assert.match(voiceMessage('sheep', 'Luna', 'Hello', 'en'), /Reply only as Luna unless the user explicitly invites multiple avatars/);
  assert.match(voiceMessage('sheep', '羚羚羊', '早上好', 'zh-CN'),
    /^\[VA voice @sheep\] 本轮由「羚羚羊」回答。除非用户明确要求多角色互动.*va --profile sheep.*\n早上好$/);
});

test('a follower uses the host binding after a two-step wake without dispatching to a second agent', async () => {
  const guest = member('sheep', '零羚羊');
  guest.voice.owner = 'default';
  const sent = [];
  const mic = createVoiceRouter({
    profile: 'default', list: async () => [peers[0], guest],
    request: async () => assert.fail('must use the host session'),
    send: async (text, binding, signal, shared, named, speak, actor) => sent.push([text, binding, shared, named, actor.id]),
  });
  const wake = await mic.resolve('羚羚羊', target, undefined, true);
  const next = await mic.resolve('来讲个故事', target, wake.address, true);
  await mic.forward(next.text, target, new AbortController().signal, next.address);
  assert.deepEqual(sent, [['来讲个故事', target, true, true, 'sheep']]);
});

for (const [platform, create] of [['macOS', createAgentVoice], ['Windows', createWindowsAgentVoice]]) {
  test(platform + ' shares one mic, routes a two-step wake and never sends to the mic owner by mistake', async t => {
    const sent = [];
    const routers = new Map();
    const request = (command, id) => routers.get(id).receive(command);
    const list = async () => Promise.all(peers.map(async p => ({ ...p, voice: await routers.get(p.id).peer() })));
    for (const p of peers) {
      routers.set(p.id, createVoiceRouter({
        profile: p.id, getName: () => p.name, state: () => ({ enabled: p.voice.mic, wakeName: p.name }),
        getTarget: async () => ({ ...target, key: p.id }), request, list,
        send: async (text, binding, signal, shared) => sent.push([binding.key, text, shared]),
      }));
    }
    const mic = routers.get('default');
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} });
    const voice = create({ send: mic.forward, resolveAddress: mic.resolve, launch: () => child, onState() {},
      capture: { start: async () => true, stop() {} } });
    t.after(() => { voice.stop(); child.stdout.end(); });
    voice.start(target, { wakeName: '小蝶' });
    const emit = async (text, type = 'user-input') => {
      child.stdout.write(JSON.stringify({ type, text, continuous: true }) + '\n');
      await setImmediate();
    };
    await emit('', 'ready');
    await emit('周围的声音');
    await emit('羚羚羊', 'user-partial');
    assert.deepEqual(sent, []);
    await emit('羚羚羊');
    assert.equal(voice.state().awaitingCommand, true);
    await emit('讲故事');
    await emit('羚羚羊，挥挥手');
    await emit('小蝶，你呢');
    await emit('其他声音');
    assert.deepEqual(sent, [['sheep','讲故事',true], ['sheep','挥挥手',true], ['a','你呢',true]]);
  });
}

test('two live microphones pick the same sender for both single and two-part commands', () => {
  const all = [peers[0], member('sheep', '零羚羊', true)];
  const route = (text, prior) => all.map(p => addressVoice(text, all, p.id, session, prior, false));
  assert.deepEqual(route('羚羚羊，跳个舞').map(r => r.address?.id), [undefined, 'sheep']);
  assert.deepEqual(route('讲个故事').map(r => r.address?.id), ['default', undefined]);
  const wake = route('羚羚羊');
  assert.deepEqual(all.map((p, i) => addressVoice('讲故事', all, p.id, session, wake[i].address).address?.id), [undefined,'sheep']);
});

test('a remembered role cannot bypass microphone arbitration, name gating or a changed team', async () => {
  const paul = member('paul', '包警长', true), jett = member('jett', '乐迪'), other = member('other', '小爱', true);
  jett.voice.owner = 'paul';
  const list = async () => [paul, jett, other];
  const host = createVoiceRouter({ profile: 'paul', list });
  const second = createVoiceRouter({ profile: 'other', list });
  const prior = (await host.resolve('乐迪，你好', target)).address;
  const follow = (router = host, requireName = false) => router.resolve('再说说', target, undefined, requireName, prior);
  assert.equal((await follow()).address.id, 'jett');
  assert.equal((await follow(second)).ignore, true);
  assert.equal((await follow(host, true)).ignore, true);
  for (const update of [{ name: '变更' }, { voice: { ...jett.voice, owner: 'other' } },
    { voice: { ...jett.voice, session: 'other' } }, { running: false }]) {
    const changed = createVoiceRouter({ profile: 'paul', list: async () => [paul, { ...jett, ...update }, other] });
    assert.equal((await follow(changed)).address.id, 'paul');
  }
});

test('a changed binding or name rejects a forwarded turn, and interruptions reach the target', async () => {
  let binding = target;
  let name = '零羚羊';
  let narration;
  const remote = createVoiceRouter({ profile: 'sheep', getName: () => name, getTarget: async () => binding,
    send: async (_, __, signal) => {
      narration = signal;
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    } });
  const local = createVoiceRouter({ profile: 'default',
    request: async command => command.type === 'voice-turn' ? remote.receive(command) : remote.cancel(command.turn) });
  const controller = new AbortController();
  const route = addressVoice('羚羚羊，讲故事', peers, 'default', session);
  const send = () => local.forward(route.text, target, controller.signal, route.address);
  binding = { ...target, sessionId: 'other' };
  await assert.rejects(send(), { code: 'VOICE_ROUTE' });
  binding = target;
  name = '改名';
  await assert.rejects(send(), { code: 'VOICE_ROUTE' });
  name = '零羚羊';
  const pending = send();
  await setImmediate();
  controller.abort();
  await pending;
  assert.ok(narration.aborted);
});

const officer = member('doberman', '杜兵警员');
officer.voice.owner = 'lab';
const team = [member('lab', '拉布拉多警长', true), officer, member('sheep', '零羚羊'), member('butterfly', '小蝶')];
const routeTeam = (text, roster = team) => addressVoice(text, roster, 'lab', session);

test('management respects the wake gate and microphone owner before routing to the host', async () => {
  const router = createVoiceRouter({ profile: 'lab', list: async () => team });
  const request = '现在关闭所有的超级飞侠，然后打开彩虹护卫队的所有人';
  const wake = await router.resolve('杜兵', target, undefined, true);
  assert.equal((await router.resolve(request, target, undefined, true)).ignore, true);
  for (const route of [
    await router.resolve(request, target, wake.address, true),
    await router.resolve('杜兵，' + request, target),
    await router.resolve(request, target, undefined, false, wake.address),
  ]) {
    assert.equal(route.address.id, 'lab');
    assert.equal(route.address.management, true);
    assert.equal(route.address.subject, 'doberman');
    assert.ok(route.text.endsWith(request));
  }
  const other = member('other', '小青', true);
  const second = createVoiceRouter({ profile: 'other', list: async () => [...team, other] });
  assert.equal((await second.resolve(request, target)).ignore, true);
  const changed = createVoiceRouter({ profile: 'lab', list: async () => [team[0], member('other', '小青', false, 'different')] });
  await assert.rejects(changed.resolve('小青，打开设置', target), { code: 'VOICE_ROUTE' });
});

test('spoken nicknames and invitations keep the command and the host binding', () => {
  for (const [input, command] of [
    ['杜冰听见没', '听见没'], ['杜兵，你好', '你好'], ['杜宾警员，你好', '你好'],
    ['杜斌别再睡懒觉了', '别再睡懒觉了'], ['你让杜兵回答一下', '回答一下'],
    ['我想让杜冰说话', '说话'], ['能不能请杜宾，讲个故事', '讲个故事'],
    ['嗯，麻烦杜兵警员回答', '回答'], ['杜兵', ''],
  ]) {
    const route = routeTeam(input);
    assert.equal(route.address.id, 'doberman', input);
    assert.equal(route.address.owner, 'lab');
    assert.equal(route.text, command);
  }
  assert.equal(routeTeam('羚羊，早上好').address.id, 'sheep');
  assert.equal(routeTeam('警长，你呢').text, '你呢');
  assert.equal(routeTeam('拉布拉多，早上好').text, '早上好');
  assert.equal(routeTeam('小碟，早上好').address.id, 'butterfly');
});

test('mentions stay with the lead and ambiguous aliases never guess a speaker', () => {
  for (const input of ['你好','我喜欢杜兵','不要让杜兵说话','如果让杜兵回答呢','杜兵的帽子是什么颜色','杜兵警员的帽子是什么颜色','小爹，你好']) {
    const route = routeTeam(input);
    assert.equal(route.address.id, 'lab', input);
    assert.equal(route.address.named, false, input);
    assert.equal(route.text, input);
  }
  const extra = member('other', '杜宾');
  assert.equal(routeTeam('杜宾，你好', [...team, extra]).address.id, 'other');
  assert.throws(() => routeTeam('杜兵，你好', [...team, member('other', '杜兵队长')]), { code: 'VOICE_ROUTE' });
  assert.throws(() => routeTeam('让杜斌回答', [team[0], member('other', '杜兵警员', false, 'elsewhere')]), { code: 'VOICE_ROUTE' });
});

for (const [platform, create] of [['macOS', createAgentVoice], ['Windows', createWindowsAgentVoice]]) {
  test(platform + ' keeps the addressed role for follow-ups until another role is named', async t => {
    const sent = [];
    const router = createVoiceRouter({
      profile: 'lab', list: async () => team,
      send: async (text, binding, signal, shared, named, speak, actor) => sent.push([actor?.id ?? 'lab', text]),
      request: async () => assert.fail('must use the lead session'),
    });
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} });
    const voice = create({ send: router.forward, resolveAddress: router.resolve, launch: () => child, onState() {},
      capture: { start: async () => true, stop() {} } });
    t.after(() => { voice.stop(); child.stdout.end(); });
    voice.start(target, {});
    child.stdout.write('{"type":"ready","continuous":true}\n');
    await setImmediate();
    for (const text of ['杜冰听见没', '你让杜斌回答一下', '杜宾警员', '你好', '今天吃什么', '警长，你呢', '接着说']) {
      child.stdout.write(JSON.stringify({ type: 'user-input', text, continuous: true }) + '\n');
      await setImmediate();
    }
    assert.deepEqual(sent, [['doberman','听见没'], ['doberman','回答一下'], ['doberman','你好'], ['doberman','今天吃什么'],
      ['lab','你呢'], ['lab','接着说']]);
  });

  test(platform + ' reopens the microphone without losing the current speaker or overriding a group request', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const paul = member('paul', '包警长', true), jett = member('jett', '乐迪'), dizzy = member('dizzy', '小爱');
    jett.voice.owner = dizzy.voice.owner = 'paul';
    const sent = [];
    const router = createVoiceRouter({
      profile: 'paul', list: async () => [paul, jett, dizzy],
      isGroupRequest: (text, members) => Boolean(groupIntent(text, members)),
      send: async (text, binding, signal, shared, named, speak, actor) => {
        sent.push(actor?.id ?? 'paul');
        return { mode: text.includes('大家') ? 'group' : 'solo' };
      },
    });
    let mic;
    const voice = create({ send: router.forward, resolveAddress: router.resolve, resumeDelay: 0, onState() {},
      stopGroup: groupStopRequest,
      launch() {
        mic = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} });
        return mic;
      },
    });
    t.after(() => voice.stop());
    voice.start(target);
    const say = async text => {
      const previous = mic;
      mic.stdout.write(JSON.stringify({ type: 'user-input', text }) + '\n');
      await setImmediate();
      t.mock.timers.tick(1);
      assert.notEqual(mic, previous);
    };
    await say('乐迪，你会飞吗');
    await say('现在关闭所有的铁铁什么飞侠 ，然后打开彩虹护卫队的所有人');
    await say('你喜欢彩虹护卫队吗');
    await say('小爱，打开设置');
    await say('你能飞多高');
    assert.deepEqual(sent, ['jett', 'paul', 'jett', 'paul', 'jett']);
    sent.length = 0;
    await say('乐迪，你会飞吗');
    t.mock.timers.tick(90000);
    await say('那你能飞多高');
    t.mock.timers.tick(90000);
    await say('还有呢');
    await say('小爱，你呢');
    await say('再说说');
    await say('大家一起聊');
    await say('现在呢');
    assert.deepEqual(sent, ['jett', 'jett', 'jett', 'dizzy', 'dizzy', 'paul', 'paul']);
    sent.length = 0;
    await say('乐迪，你好');
    t.mock.timers.tick(100000);
    await say('Open settings');
    t.mock.timers.tick(20001);
    await say('在吗');
    await say('乐迪，你好');
    await say('停下');
    await say('在吗');
    await say('乐迪，你好');
    voice.stop();
    voice.start(target);
    await say('在吗');
    assert.deepEqual(sent, ['jett', 'paul', 'paul', 'jett', 'paul', 'jett', 'paul']);
  });
}

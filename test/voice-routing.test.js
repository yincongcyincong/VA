import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { createAgentVoice } from '../desktop/agent-voice.js';
import { createWindowsAgentVoice } from '../desktop/windows-agent-voice.js';
import { addressVoice, createVoiceRouter, voiceMessage, voiceSession } from '../desktop/voice-routing.js';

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

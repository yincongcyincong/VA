import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { parseConfigCommand } from '../lib/configuration.js';
import { createRolePrompt, groupPersona } from '../desktop/character-performance.js';
import { createGroupChat, groupIntent, parseScene, scenePrompt } from '../desktop/group-chat.js';
import { voiceSession } from '../desktop/voice-routing.js';

const binding = { provider: 'claude', sessionId: 'SESSION-1' };
const session = voiceSession(binding);
const actor = (id, name) => ({ id, name, running: true, voice: { session, mic: id === 'default', mode: 'auto' },
  persona: name + '的人设', actions: ['wave', 'nod'], expressions: ['smile'] });
const cast = [actor('default', '小蝶'), actor('lab', '拉布拉多警长'), actor('dog', '杜兵')];
const lines = [{ role: 'lab', text: '出发吧！', action: 'wave' }, { role: 'dog', text: '收到。', expression: 'smile' }];

test('automatic group chat, explicit theater and fixed modes preserve single-name addressing', () => {
  assert.equal(groupIntent('你们觉得晚饭吃什么？', cast).mode, 'group');
  assert.equal(groupIntent('大家演一段森林探险', cast).mode, 'theater');
  assert.equal(groupIntent('小蝶，大家一起聊聊', cast, 'auto', true).mode, 'group');
  assert.equal(groupIntent('今天吃什么', cast), undefined);
  const guest = { ...cast[2], voice: { ...cast[2].voice, owner: 'default' } };
  for (const message of ['请让杜兵介绍自己', '小蝶，让杜兵介绍自己']) {
    assert.deepEqual(groupIntent(message, [cast[0], guest]), {mode:'solo', cast:[guest]});
  }
  assert.equal(groupIntent('小蝶，不要让杜兵发言', [cast[0], guest]), undefined);
  assert.equal(groupIntent('今天吃什么', cast, 'group').mode, 'group');
  assert.equal(groupIntent('今天吃什么', cast, 'theater').mode, 'theater');
  assert.equal(groupIntent('今天吃什么', cast, 'group', true), undefined);
  assert.equal(groupIntent('杜兵，介绍一下小蝶', cast, 'theater'), undefined);
  assert.equal(groupIntent('小蝶，你和杜兵是怎么认识的？', cast), undefined);
  assert.equal(groupIntent('如果你们演个故事会怎样？', cast), undefined);
  assert.equal(groupIntent('大家不要演了', cast), undefined);
  assert.equal(groupIntent('大家好', cast, 'off'), undefined);
  assert.equal(groupIntent('大家好', [cast[0]]), undefined);
  assert.equal(groupIntent('Everyone, what do you think?', cast).mode, 'group');
  assert.equal(groupIntent('Act out a short story', cast).mode, 'theater');
  assert.equal(groupIntent("Don't act out a story", cast), undefined);
  for (const text of ['小蝶，让拉布拉多警长和杜兵演个故事', '拉布拉多警长，和杜兵演一段', '请杜兵和拉布拉多警长演个故事']) {
    const selected = groupIntent(text, cast);
    assert.equal(selected.mode, 'theater');
    assert.deepEqual(selected.cast.map(a => a.id).sort(), ['dog', 'lab']);
  }
});

test('a hosted avatar can answer alone with the controller session', () => {
  const [actor] = cast;
  assert.deepEqual(parseScene('你好', [actor], 'solo'), [{ role: actor.id, text: '你好' }]);
  assert.throws(() => parseScene({ turns: lines }, [actor], 'solo'), { code: 'GROUP_REPLY' });
  assert.throws(() => parseScene('{broken', [actor], 'solo'), { code: 'GROUP_REPLY' });
});

test('group introductions require an invitation to introduce oneself', () => {
  for (const message of ['那每一个成员都介绍一下吧。', '每个人介绍一下', '请每一位成员分别介绍一下自己',
    '小蝶，让所有人轮流自我介绍', '大家做个自我介绍吧', '你们都介绍一下自己',
    'Could each member introduce themselves?', 'Please introduce yourselves.', 'Everyone, introduce yourself!']) {
    assert.deepEqual(groupIntent(message, cast), { mode: 'group', cast, introductions: true }, message);
  }
  for (const message of ['大家不要自我介绍', '别让每个人介绍自己', '杜兵，介绍一下自己', '杜兵，向大家介绍一下自己', '每个人介绍一下今天的安排',
    '每个人都介绍过了吗？', '介绍一下每位成员', '重新介绍一下吧', 'Everyone, do not introduce yourselves.',
    'Please introduce yourself.', 'You should not introduce yourselves.', 'Can each member introduce the project?']) {
    assert.equal(groupIntent(message, cast), undefined, message);
  }
  const [alice, bob, carol] = ['Alice', 'Bob', 'Carol'].map(name => actor(name.toLowerCase(), name));
  assert.deepEqual(groupIntent('Carol and Alice, introduce yourselves.', [alice, bob, carol]),
    { mode: 'group', cast: [carol, alice], introductions: true });
  assert.equal(groupIntent('每个人介绍一下', cast, 'off'), undefined);
});

test('personas and supported gestures are included without single-character tools or session keys', () => {
  const character = { name: '小蝶', prompt: createRolePrompt('{{name}}很活泼。') };
  assert.equal(groupPersona(character, 'zh-CN'), '小蝶很活泼。');
  const prompt = scenePrompt('theater', cast, 'zh-CN');
  assert.match(prompt, /杜兵的人设/);
  assert.match(prompt, /wave/);
  assert.ok(!prompt.includes(session));
  assert.match(scenePrompt('group', cast, 'en'), /6 lines/);
});

test('unknown speakers, ambiguous names, overlong or incomplete scenes never reach the renderer', () => {
  const reply = { turns: [lines[0], { role: '杜兵', text: '收到。', action: 'unknown', expression: 'smile' }] };
  assert.deepEqual(parseScene('```json\n' + JSON.stringify(reply) + '\n```', cast, 'group'), lines);
  for (const data of ['broken', {}, { turns: [lines[0]] }, { turns: [...lines, {role:'unknown', text:'x'}] },
    { turns: [...lines, {role:'lab', text:'x'.repeat(301)}] }, { turns: Array(4).fill(lines).flat() }]) {
    assert.throws(() => parseScene(data, cast, 'group'), { code: 'GROUP_REPLY' });
  }
  assert.throws(() => parseScene(reply, [...cast, actor('other','杜兵')], 'theater'), { code: 'GROUP_REPLY' });
  assert.equal(parseScene({turns: Array(6).fill(lines).flat()}, cast, 'theater').length, 12);
});

function room(t, generate, play, target = binding, delegates = {}, prepare, roster = cast) {
  const calls = [], played = [], prepared = [], errors = [], cues = [];
  const peers = new Map();
  const host = roster.find(m => m.voice.mic).id;
  const targets = new Map(roster.map(member => [member.id, target]));
  const members = roster.map(m => {
    const agent = delegates[m.id] && { provider: 'custom', sessionId: 'test-' + m.id };
    return { ...m, agent, voice: { ...m.voice, session: voiceSession(target), ...(agent && { agent, owner: host }) } };
  });
  const list = async () => [...members, { ...actor('closed', '小雪'), running: false },
    { ...actor('other', '其他'), voice: { mode: 'auto', session: voiceSession({ ...target, provider: 'codex' }) } },
    { ...actor('disabled', '退出'), voice: {session, mode:'off'} }];
  for (const member of members) {
    const instance = createGroupChat({
      profile: member.id, mode: () => 'auto', language: () => 'zh-CN', list,
      target: async () => targets.get(member.id), request: async (command, id) => peers.get(id).receive(command),
      describe: async () => member,
      owner: () => member.voice.owner, respond: delegates[member.id],
      generate: async (...args) => {
        calls.push(args);
        return generate ? generate(...args) : JSON.stringify({turns:lines});
      },
      cue: (pid, text) => cues.push([member.id, text]),
      play: async (line, _, signal, speak, announce) => {
        assert.equal(member.id, line.role);
        played.push(line);
        if (play) await play(line, signal, announce);
      },
      prepare: async (text, signal) => {
        prepared.push([member.id, text]);
        await prepare?.(text, signal);
      },
      interrupt: async () => {}, report: e => errors.push(e),
    });
    peers.set(member.id, instance);
  }
  const lead = peers.get(host);
  t.after(() => lead.stop());
  const start = async (message = '让拉布拉多警长和杜兵演一段故事') => {
    const members = await lead.roster(target);
    return lead.start({ binding: target, members, intent: lead.intent(message, members), message });
  };
  return { lead, peers, calls, played, prepared, targets, errors, start, cues };
}

test('six introductions play once each with the host first, even when the script skips and repeats roles', async t => {
  const paul = actor('paul', '包警长');
  paul.voice.mic = true;
  const roster = [actor('jett', '乐迪'), paul, actor('dizzy', '小爱'), actor('donnie', '多多'),
    actor('mira', '小青'), actor('golden-boy', '金小子')];
  const tasks = [];
  const r = room(t, () => ({ turns: [
    { role: 'donnie', text: '我是多多！', action: 'wave' }, { role: 'donnie', text: '又是我！' },
    { role: 'paul', text: '大家好，我是包警长！' },
  ] }), undefined, binding, {
    dizzy: async task => { tasks.push(task); return '我叫小爱。'; },
  }, undefined, roster);
  for (const message of ['那每一个成员都介绍一下吧。', '重新介绍一下吧']) {
    const result = await r.start(message);
    await setImmediate();
    assert.match(r.calls.at(-1)[2], /自我介绍/);
    assert.match(tasks.at(-1), /介绍/);
    assert.deepEqual(result.turns.map(line => line.role), ['paul', 'jett', 'dizzy', 'donnie', 'mira', 'golden-boy']);
    assert.deepEqual(r.played.slice(-6), result.turns);
    assert.match(result.turns[1].text, /乐迪/);
    assert.equal(result.turns[2].text, '我叫小爱。');
    assert.deepEqual(result.turns[3], { role: 'donnie', text: '我是多多！', action: 'wave' });
  }
  assert.equal(tasks.length, 2);
  assert.equal(r.played.length, 12);
  assert.deepEqual(r.errors, []);
});

test('a repeat follows the named introduction order only until the next unrelated message', async t => {
  const r = room(t, () => ({ turns: [{ role: 'lab', text: '我是警长。' }] }));
  const members = await r.lead.roster(binding);
  const repeat = '重新介绍一下吧';
  assert.equal(r.lead.intent(repeat, members), undefined);
  await r.start('小蝶，让杜兵和拉布拉多警长轮流自我介绍');
  await setImmediate();
  await r.start(repeat);
  await setImmediate();
  assert.deepEqual(r.played.map(line => line.role), ['dog', 'lab', 'dog', 'lab']);
  assert.equal(r.lead.intent('今天天气怎么样？', members), undefined);
  assert.equal(r.lead.intent(repeat, members), undefined);
});

test('a fresh binding cannot inherit a previous team introduction', async t => {
  const r = room(t, () => ({ turns: [...Array(6).fill(lines[0]), lines[1]] }));
  await r.start('每个人介绍一下');
  await setImmediate();
  assert.deepEqual(r.played.map(line => line.role), ['default', 'lab', 'dog']);
  const other = voiceSession({ ...binding, sessionId: 'session-2' });
  const members = cast.map(m => ({ ...m, voice: { ...m.voice, session: other } }));
  assert.equal(r.lead.intent('重新介绍一下吧', members), undefined);
});

test('only the microphone receives spoken words, never the raw bubble or another prepared line', async t => {
  const gate = Promise.withResolvers();
  const r = room(t, undefined, async (line, _, announce) => {
    if (line.role === 'lab') {
      await announce('出发');
      await gate.promise;
    }
  });
  await r.start();
  await setImmediate();
  assert.deepEqual(r.cues, [['default', '出发']]);
  gate.resolve();
  await setImmediate();
  assert.deepEqual(r.cues[1], ['default', undefined]);
  assert.deepEqual(r.cues.filter(([, text]) => text), [['default', '出发']]);
  assert.deepEqual(r.errors, []);
});

test('one shared script starts voice preparation across the cast but plays strictly in order', async t => {
  const gate = Promise.withResolvers();
  const script = [...lines, { role: 'default', text: '我也来。' }, { role: 'dog', text: '快来！' }];
  const ready = [];
  const r = room(t, () => ({ turns: script }), async line => { if (line.role === 'lab') await gate.promise; },
    binding, {}, async text => {
      if (text === lines[0].text) await gate.promise;
      ready.push(text);
    });
  const roster = await r.lead.status(true);
  assert.deepEqual(roster.members.map(m => m.id), ['default','lab','dog']);
  const result = await r.start('大家聊聊');
  await setImmediate();
  assert.equal(r.calls.length, 1);
  assert.deepEqual(result.turns, script);
  assert.deepEqual(r.played, [lines[0]]);
  assert.deepEqual(r.prepared, script.map(line => [line.role, line.text]));
  assert.deepEqual(ready, ['收到。', '我也来。', '快来！']);
  assert.equal((await r.peers.get('dog').status()).active.speaker, 'lab');
  gate.resolve();
  await setImmediate();
  assert.deepEqual(r.played, script);
  assert.ok([...r.peers.values()].every(p => !p.active));
  assert.deepEqual(r.errors, []);
});

test('a child can speak while the next one writes, preserving the active child prompt and exact order', async t => {
  const gate = Promise.withResolvers();
  const r = room(t, () => ({ turns: lines }), undefined, binding, {
    lab: async () => '第一句',
    dog: async (_, prompt) => {
      assert.match(prompt, /第一句/);
      await gate.promise;
      return '第二句';
    },
  });
  const run = r.start();
  await setImmediate();
  assert.doesNotMatch(r.calls[0][2], /小蝶的人设/);
  assert.deepEqual(r.played, [{ role: 'lab', text: '第一句' }]);
  assert.match(r.peers.get('dog').assignedPrompt, /第一句/);
  assert.equal((await r.lead.status()).active.total, 2);
  gate.resolve();
  const result = await run;
  await setImmediate();
  assert.deepEqual(r.played, result.turns);
  assert.equal(r.played[1].text, '第二句');
  assert.deepEqual(r.errors, []);
});

test('stopping a pipeline aborts speech, pending synthesis and generation without playing a late answer', async t => {
  const pending = Promise.withResolvers();
  const signals = [];
  const wait = async (_, signal) => {
    signals.push(signal);
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
  };
  const r = room(t, undefined, wait, binding, {
    dog: async (_, __, signal) => {
      signals.push(signal);
      await pending.promise;
      return '来迟了';
    },
  }, wait);
  const members = await r.lead.roster(binding);
  const run = r.lead.start({ binding, members, intent: {mode:'group', cast:members}, orders:[
    lines[0], { role:'default', text:'不要播放' }, { role:'dog', instruction:'请回答' },
  ] });
  await setImmediate();
  assert.equal(signals.length, 4);
  assert.deepEqual(r.played, [lines[0]]);
  await r.peers.get('lab').stop();
  assert.ok(signals.every(signal => signal.aborted));
  pending.resolve();
  await assert.rejects(run, { name: 'AbortError' });
  await setImmediate();
  assert.deepEqual(r.played, [lines[0]]);
  assert.ok([...r.peers.values()].every(p => !p.active));
  assert.deepEqual(r.errors, []);
});

test('a failed speaker interrupts the next child and reports the original playback error', async t => {
  const failure = new Error('speaker lost');
  const r = room(t, () => ({ turns: lines }), async () => { throw failure; }, binding, {
    dog: async (_, __, signal) => {
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      signal.throwIfAborted();
    },
  });
  await assert.rejects(r.start(), failure);
  assert.deepEqual(r.played, [lines[0]]);
  assert.ok([...r.peers.values()].every(p => !p.active));
});

test('a caller can cancel after the script returns, and silent scenes skip synthesis', async t => {
  const r = room(t, undefined, async (_, signal) => new Promise(resolve => signal.addEventListener('abort', resolve)));
  const controller = new AbortController();
  const members = await r.lead.roster(binding);
  await r.lead.start({ binding, members, intent:{ mode:'group', cast: members }, turns: lines, speak:false,
    signal: controller.signal });
  await setImmediate();
  controller.abort();
  await setImmediate();
  assert.deepEqual(r.prepared, []);
  assert.deepEqual(r.played, [lines[0]]);
  assert.ok([...r.peers.values()].every(p => !p.active));
});

test('DeepSeek can ask any participant for the shared prompt only during script generation', async t => {
  const target = { provider: 'deepseekharness', sessionId: 'session-123' };
  const r = room(t, async (_, __, prompt) => {
    for (const member of r.peers.values()) {
      assert.equal(member.context(target), prompt);
      assert.equal(member.context(binding), undefined);
    }
    return JSON.stringify({ turns: lines });
  }, async () => assert.equal(r.lead.context(target), undefined), target);
  await r.start();
  await setImmediate();
  assert.deepEqual(r.errors, []);
  assert.equal(r.lead.context(target), undefined);
});

test('a participant can cancel all remaining dialogue or interrupt generation', async t => {
  const r = room(t, undefined, async (_, signal) => new Promise(resolve => signal.addEventListener('abort', resolve)));
  await r.start();
  await setImmediate();
  assert.equal(r.lead.wantsStop('停一下'), true);
  assert.equal((await r.peers.get('dog').stop()).stopped, true);
  await setImmediate();
  assert.deepEqual(r.played, [lines[0]]);
  assert.ok([...r.peers.values()].every(p => !p.active));
  const pending = room(t, async (_, __, ___, signal) => {
    await new Promise(resolve => signal.addEventListener('abort', resolve));
    return JSON.stringify({ turns: lines });
  });
  const run = pending.start();
  await setImmediate();
  await pending.peers.get('lab').stop();
  await assert.rejects(run, {name:'AbortError'});
  assert.deepEqual(pending.played, []);
});

test('a binding change aborts the scene before the next line', async t => {
  const r = room(t, undefined, async () => r.targets.set('dog', {...binding, sessionId:'changed'}));
  await r.start();
  await setImmediate();
  assert.deepEqual(r.played, [lines[0]]);
  assert.equal(r.errors[0].code, 'GROUP_CHANGED');
  assert.ok([...r.peers.values()].every(p => !p.active));
});

test('group settings and structured turns are available through the shared CLI and MCP schema', () => {
  for (const groupMode of ['auto','group','theater','off']) {
    const patch = parseConfigCommand({ operation:'set', target:'desktop', value:{groupMode} });
    assert.equal(patch.value.groupMode, groupMode);
  }
  const command = (target,value) => parseConfigCommand({ operation:'run',target,value });
  for(const target of ['group-status','group-stop']) assert.equal(command(target).target, target);
  assert.equal(command('group-chat',{mode:'group',message:'吃什么？'}).value.mode, 'group');
  assert.deepEqual(command('group-play',{mode:'theater',turns:lines}).value.turns, lines);
  assert.equal(command('group-play', { mode: 'solo', turns: [lines[0]] }).value.mode, 'solo');
  assert.throws(() => command('group-play', { mode: 'solo', turns: lines }));
  assert.throws(() => command('team-list'));
  const create = { id: 'luna', avatar: { id: 'va-cover' }, agent: { provider: 'claude', newSession: true } };
  assert.deepEqual(command('group-assign', create).value, create);
  for (const agent of [{provider:'claude'}, {...create.agent, sessionId:'x'}, {...create.agent, command:'extra'}])
    assert.throws(() => command('group-assign', { ...create, agent }));
  assert.throws(() => command('group-direct', { orders: [{ role: 'luna', instruction: 'hi', text: 'hi' }] }));
  assert.throws(() => parseConfigCommand({ operation: 'set', target: 'agent', value: { localAgent: { allowMultipleSessions: true } } }));
  assert.throws(() => command('group-play',{mode:'theater',turns:[...lines,{role:'lab',text:'ok',command:'anything'}]}));
});

test('the host plans the scene and two independent agents hear prior dialogue, not each other’s prompts', async t => {
  const calls = [];
  const r = room(t, async (_message, _binding, prompt) => {
    assert.match(prompt, /独立子会话/);
    assert.doesNotMatch(prompt, /test-lab|test-dog/);
    return { turns: [{ role: 'lab', text: '提出问题' }, { role: 'dog', text: '回答问题' }] };
  }, undefined, binding, {
    lab: async (task, prompt) => {
      calls.push(task);
      assert.doesNotMatch(prompt, /杜兵的人设/);
      return '看见小兔了吗？';
    },
    dog: async (task, prompt) => {
      calls.push(task);
      assert.match(prompt, /看见小兔了吗/);
      assert.doesNotMatch(prompt, /拉布拉多警长的人设/);
      return '{"turns":[{"role":"dog","text":"它在树后。","action":"wave"}]}';
    },
  });
  const result = await r.start();
  await setImmediate();
  assert.equal(r.calls.length, 1);
  assert.deepEqual(calls, ['提出问题', '回答问题']);
  assert.deepEqual(result.turns, [{role:'lab',text:'看见小兔了吗？'}, {role:'dog',text:'它在树后。',action:'wave'}]);
  assert.deepEqual(r.played, result.turns);
  assert.deepEqual(r.errors, []);
});

test('direct orders avoid calling the host again, reject impersonation and can be interrupted', async t => {
  const tasks = [];
  const r = room(t, undefined, undefined, binding, {
    lab: async (task, _, signal) => {
      tasks.push(task);
      if (task === '等待') await new Promise(resolve => signal.addEventListener('abort', resolve));
      return '回答';
    },
    dog: async () => { throw Error('wrong target'); },
  });
  const members = await r.lead.roster(binding);
  const start = orders => r.lead.start({ binding, members, orders, intent: {mode:'group', cast: members} });
  await assert.rejects(start([{ role:'lab', instruction:'开始' }, {role:'dog',text:'代写'}]), { code: 'GROUP_INVALID' });
  assert.deepEqual(tasks, []);
  const pending = start([{ role:'lab',instruction:'等待' }, {role:'dog',instruction:'接话'}]);
  await setImmediate();
  await r.lead.stop();
  await assert.rejects(pending, {name:'AbortError'});
  assert.deepEqual(tasks, ['等待']);
  assert.deepEqual(r.calls, []);
  assert.deepEqual(r.played, []);
  assert.ok([...r.peers.values()].every(p => !p.active));
});

test('natural requests select the hosted speaker, preserving multi-role requests', () => {
  const dog = actor('dog', '杜兵警员');
  dog.voice.owner = 'lab';
  const roster = [cast[1], dog, cast[0]];
  for (const text of ['你让杜兵回答一下', '警长，麻烦让杜斌讲个笑话', '我想听杜冰说话', '请杜宾警员介绍自己']) {
    assert.deepEqual(groupIntent(text, roster), { mode:'solo', cast:[dog] }, text);
  }
  assert.deepEqual(groupIntent('请杜兵和小蝶轮流回答', roster).cast, [dog, cast[0]]);
  for (const text of ['今天吃什么', '别让杜兵说话', '我刚才让杜兵回答了', '如果你让杜兵说话呢'])
    assert.equal(groupIntent(text, roster), undefined);
});

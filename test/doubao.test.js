import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createDoubaoClient } from '../desktop/doubao-client.js';
import { ControlError } from '../lib/control.js';

const existing = { title: '测试对话', route: 'fixture-route', reply: '旧回复' };

test('client binding returns native errors and cannot finish after switching modes', async t => {
  const window = Promise.withResolvers();
  const client = createDoubaoClient({
    request: () => window.promise, onChange: () => {}, onReply: () => {}, onInput: () => {},
  });
  t.after(() => client.unbind());
  let active = true;
  const binding = client.bind(() => active);
  active = false;
  window.resolve(existing);
  await assert.rejects(binding, { code: 'CANCELED' });
  assert.equal(client.state().client.title, undefined);
  const unavailable = createDoubaoClient({
    request: async () => { throw new ControlError('CLIENT_ROUTE', '未找到会话'); },
  });
  await assert.rejects(unavailable.bind(() => true), { code: 'CLIENT_ROUTE' });
});

test('client sends role context once and shows replies from the bound conversation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = [];
  const replies = [];
  let visible = existing;
  const client = createDoubaoClient({
    request: async command => {
      requests.push(command);
      if (command.op === 'inspect') return visible;
      assert.equal(command.route, existing.route);
    },
    onChange: () => {}, onReply: reply => replies.push(reply), onInput: () => {},
  });
  t.after(() => client.unbind());
  await client.bind(() => true);
  assert.equal(client.state().client.title, '测试对话');
  const first = client.send('你好', { context: '角色可以挥手' });
  await setImmediate();
  assert.match(requests.at(-1).text, /【VA 角色能力】角色可以挥手/);
  visible = { ...existing, reply: '你好呀' };
  t.mock.timers.tick(1000);
  assert.deepEqual(await first, { reply: '你好呀' });
  await setImmediate();
  const second = client.send('继续', { context: '角色可以挥手' });
  await setImmediate();
  assert.equal(requests.at(-1).text, '继续');
  visible = { ...existing, reply: '继续聊' };
  t.mock.timers.tick(1000);
  assert.deepEqual(await second, { reply: '继续聊' });
  assert.deepEqual(replies, ['你好呀', '继续聊']);
  assert.equal(client.state().client.contextSent, true);
});

test('starting captions can pick an empty new chat and follow it after the first message', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const draft = { route: 'chrome://doubao-chat/chat', title: '豆包 · 新对话', provisional: true };
  const created = { route: draft.route + '/456', title: '新建的对话', provisional: false, reply: '你好' };
  const requests = [];
  const prompt = '你在我的桌面上有一个身体。';
  let visible = existing;
  const client = createDoubaoClient({
    async request(command) {
      requests.push(command);
      if (command.op === 'send') return;
      if (visible === created && command.route === draft.route) assert.equal(command.text, prompt);
      return visible;
    },
    onChange: () => {}, onReply: () => {}, onInput: () => {},
  });
  t.after(() => client.unbind());
  await client.bind(() => true);
  visible = draft;
  await client.ensureBinding(() => true, true);
  assert.equal(client.state().client.title, draft.title);
  await client.send(undefined, { context: prompt, sync: 'voice' });
  assert.deepEqual(requests.at(-1), { op: 'send', route: draft.route, text: prompt });
  visible = created;
  t.mock.timers.tick(1000);
  await setImmediate();
  assert.equal(client.state().client.title, created.title);
  await client.read();
  assert.deepEqual(requests.at(-1), { op: 'read', route: created.route });
});

test('voice context sends plain text to the bound chat and normal messages restore the text context', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = [];
  let reply = existing.reply;
  const client = createDoubaoClient({
    request: async command => {
      if (command.op === 'inspect') return { ...existing, reply };
      requests.push(command);
    },
    onChange: () => {}, onReply: () => {}, onInput: () => {},
  });
  t.after(() => client.unbind());
  await client.bind(() => true);
  async function turn(job, answer) {
    await setImmediate();
    reply = answer;
    t.mock.timers.tick(1000);
    await job;
    await setImmediate();
  }
  const textContext = '用 va act wave 挥手。';
  await turn(client.send('你好', { context: textContext }), '你好呀');
  client.noteDance(1);
  const synced = await client.send(undefined, { sync: 'voice', context: '桌面角色可以跳舞，会根据你的回复调整动作。' });
  assert.deepEqual(synced, { sent: true });
  assert.equal(client.state().busy, false);
  assert.deepEqual(requests.at(-1), { op: 'send', route: existing.route,
    text: '桌面角色可以跳舞，会根据你的回复调整动作。' });
  await turn(client.send('回到文字', { context: textContext }), '回来啦');
  assert.match(requests.at(-1).text, /【VA 角色能力】用 va act wave.*【VA 动作反馈】/s);
  const english = { language: 'en', context: 'Reply in English.' };
  client.noteDance(1, '侧步摇摆');
  await turn(client.send('继续聊同一个话题', english), 'Let’s keep talking.');
  assert.match(requests.at(-1).text, /\[VA Avatar Capabilities\]\nReply in English\./u);
  assert.match(requests.at(-1).text, /\[VA Action Update\].+Side-step sway/u);
  assert.match(requests.at(-1).text, /\[Current Message\]\n继续聊同一个话题$/u);
  await turn(client.send('Keep going', english), 'Sure.');
  assert.equal(requests.at(-1).text, 'Keep going');
  await client.send(undefined, { ...english, sync: 'voice' });
  assert.equal(requests.at(-1).text, 'Reply in English.');
});

test('client polling exposes only the current binding problem and recovers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let missing = false;
  const client = createDoubaoClient({
    request: async () => {
      if (missing) throw new ControlError('CLIENT_ROUTE', '请切回测试对话');
      return existing;
    },
    onChange: () => {}, onReply: () => {}, onInput: () => {},
  });
  t.after(() => client.unbind());
  await client.bind(() => true);
  missing = true;
  t.mock.timers.tick(1000);
  await setImmediate();
  assert.equal(client.state().client.problemCode, 'CLIENT_ROUTE');
  missing = false;
  t.mock.timers.tick(1000);
  await setImmediate();
  assert.equal(client.state().client.problemCode, undefined);
  assert.equal(client.state().client.problem, '');
});

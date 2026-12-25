import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { createAgentVoice } from '../desktop/agent-voice.js';
import { ControlError } from '../lib/control.js';

function fixture(t, send, options = {}) {
  const children = [];
  const voice = createAgentVoice({
    binary: '/test/voice',
    launch: (binary, args) => {
      assert.equal(binary, '/test/voice');
      if (!options.capture) assert.deepEqual(args, ['--agent-microphone']);
      const child = new EventEmitter();
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.kill = t.mock.fn();
      child.args = args;
      child.emitLine = event => child.stdout.write(JSON.stringify(event) + '\n');
      children.push(child);
      return child;
    },
    onState: () => {},
    send,
    resumeDelay: 1,
    ...options,
  });
  t.after(() => {
    voice.stop();
    for (const child of children) child.stdout.end();
  });
  return { voice, children };
}

test('barge-in filters echoed text, stops on a partial and only sends the final transcript', async t => {
  const sent = [];
  const interrupt = t.mock.fn();
  const capture = { start: t.mock.fn(async () => true), stop: t.mock.fn() };
  const { voice, children } = fixture(t, async (text, target) => sent.push([text, target]), { capture, interrupt });
  const target = { sessionId: 'bound' };
  voice.start(target);
  const [mic] = children;
  assert.deepEqual(mic.args, ['--agent-pcm']);
  mic.emitLine({ type: 'ready' });
  await setTimeout(0);
  assert.equal(voice.state().canInterrupt, true);
  const id = capture.start.mock.calls[0].arguments[0];
  const blocks = [];
  mic.stdin.on('data', bytes => blocks.push(bytes));
  voice.acceptAudio(id + 1, Buffer.from([0, 0]));
  voice.acceptAudio(id, Buffer.from([1, 0]));
  assert.deepEqual(blocks, [Buffer.from([1, 0])]);

  voice.setPlayback(true, '我们今天来讲，桌面角色。');
  mic.emitLine({ type: 'user-partial', text: '今' });
  mic.emitLine({ type: 'user-partial', text: '我们今天来讲' });
  mic.emitLine({ type: 'user-input', text: '我们今天来讲桌面角色' });
  assert.equal(interrupt.mock.callCount(), 0);
  assert.deepEqual(sent, []);
  mic.emitLine({ type: 'user-partial', text: '等等' });
  assert.equal(voice.state().interrupting, true);
  assert.equal(interrupt.mock.callCount(), 1);
  assert.deepEqual(sent, []);
  voice.setPlayback(false);
  mic.emitLine({ type: 'user-partial', text: '等等换个' });
  mic.emitLine({ type: 'user-input', text: '桌面角色' });
  assert.deepEqual(sent, []);
  mic.emitLine({ type: 'user-input', text: '等等，换个话题' });
  assert.equal(voice.state().interrupting, false);
  assert.deepEqual(sent, [['等等，换个话题', target]]);
  assert.equal(interrupt.mock.callCount(), 1);
  assert.equal(mic.kill.mock.callCount(), 0);
  assert.equal(children.length, 1);
  voice.stop();
  assert.deepEqual(capture.stop.mock.calls[0].arguments, [id]);
});

test('a selected microphone language is passed to both macOS capture paths', async t => {
  const capture = { start: async () => false, stop() {} };
  const { voice, children } = fixture(t, async () => {}, { capture });
  const target = { sessionId: 'bound' };
  voice.start(target, { language: 'en-US' });
  assert.deepEqual(children[0].args, ['--agent-pcm', '--language', 'en-US']);
  children[0].emitLine({ type: 'ready' });
  await setTimeout(0);
  assert.deepEqual(children[1].args, ['--agent-microphone', '--language', 'en-US']);
  voice.stop();
  voice.start(target, { language: 'zh-CN' });
  assert.deepEqual(children[2].args, ['--agent-pcm', '--language', 'zh-CN']);
});

test('barge-in without a final transcript clears the hold without sending a message', async t => {
  const capture = { start: async () => true, stop() {} };
  const { voice, children } = fixture(t, () => assert.fail('must not send a partial'),
    { capture, interrupt() {}, interruptionTimeout: 5 });
  voice.start({ sessionId: 'bound' });
  const [mic] = children;
  mic.emitLine({ type: 'ready' });
  await setTimeout(0);
  voice.setPlayback(true, 'VA 在说话');
  mic.emitLine({ type: 'user-partial', text: '打断一下' });
  voice.setPlayback(false);
  assert.equal(voice.state().interrupting, true);
  await setTimeout(15);
  assert.equal(voice.state().interrupting, false);
});

test('unsupported echo cancellation falls back to the default turn-taking microphone', async t => {
  const capture = { start: async () => false, stop: t.mock.fn() };
  const { voice, children } = fixture(t, () => assert.fail('stale capture must not send'),
    { capture, interrupt() {} });
  voice.start({ sessionId: 'bound' });
  children[0].emitLine({ type: 'ready' });
  await setTimeout(0);
  children[1].emitLine({ type: 'ready', message: '正在监听' });
  assert.equal(voice.state().canInterrupt, false);
  assert.match(voice.state().message, /回声消除不可用/);
  assert.deepEqual(children[1].args, ['--agent-microphone']);
  assert.equal(children[0].kill.mock.callCount(), 1);
  voice.setPlayback(true, '正在说话');
  children[0].emitLine({ type: 'user-input', text: '前一个麦克风结果' });
  assert.equal(children[1].kill.mock.callCount(), 1);
  voice.setPlayback(false);
  await setTimeout(15);
  assert.deepEqual(children[2].args, ['--agent-microphone']);
});

test('a recognition interruption resumes on the same Agent without resending the previous turn', async t => {
  const sent = [];
  const capture = { start: async () => true, stop: t.mock.fn() };
  const { voice, children } = fixture(t, async (text, target) => sent.push([text, target]), { capture });
  const target = { sessionId: 'bound' };
  voice.start(target, { language: 'zh-CN' });
  children[0].emitLine({ type: 'ready' });
  await setTimeout(0);
  children[0].emitLine({ type: 'user-input', text: '第一句' });
  await setTimeout(0);
  voice.setPlayback(true, '回复');
  children[0].emitLine({ type: 'error', message: '识别已中断', retryable: true });
  assert.equal(voice.state().enabled, true);
  assert.equal(children.length, 1);
  assert.equal(capture.stop.mock.callCount(), 1);
  voice.setPlayback(false);
  await setTimeout(15);
  assert.deepEqual(children[1].args, ['--agent-pcm', '--language', 'zh-CN']);
  children[0].emitLine({ type: 'user-input', text: '旧识别器的结果' });
  children[1].emitLine({ type: 'ready' });
  await setTimeout(0);
  children[1].emitLine({ type: 'user-input', text: '第二句' });
  assert.deepEqual(sent, [['第一句', target], ['第二句', target]]);
});

test('repeated native recognition interruptions fall back once and then stop retrying', async t => {
  const capture = { start: async () => true, stop() {} };
  const { voice, children } = fixture(t, () => assert.fail('no transcript was recognized'), { capture });
  voice.start({ sessionId: 'bound' });
  const failed = { type: 'error', message: '识别已中断', retryable: true };
  children[0].emitLine(failed);
  await setTimeout(15);
  assert.deepEqual(children[1].args, ['--agent-pcm']);
  children[1].emitLine(failed);
  await setTimeout(15);
  assert.deepEqual(children[2].args, ['--agent-microphone']);
  children[2].emitLine(failed);
  await setTimeout(15);
  assert.equal(voice.state().enabled, false);
  assert.equal(voice.state().problem, failed.message);
  assert.equal(children.length, 3);
});

test('VA forwards a final microphone transcript only once and pauses until playback ends', async t => {
  const sent = [];
  const pending = Promise.withResolvers();
  const { voice, children } = fixture(t, async (text, target) => {
    sent.push({ text, target });
    return pending.promise;
  });
  const target = { key: 'selected-agent', sessionId: 'selected-session' };
  assert.equal(voice.state().enabled, false);
  voice.start(target);
  const [first] = children;
  first.emitLine({ type: 'ready', message: '正在监听' });
  assert.equal(voice.state().message, '正在监听');
  first.emitLine({ type: 'user-input', text: '  ' });
  assert.deepEqual(sent, []);
  first.emitLine({ type: 'user-input', text: '  你好  ' });
  first.emitLine({ type: 'user-input', text: '同一轮的重复事件' });
  assert.deepEqual(sent, [{ text: '你好', target }]);
  assert.equal(first.kill.mock.callCount(), 1);
  assert.equal(first.stdin.destroyed, true);
  voice.setPlayback(true);
  pending.resolve();
  await setTimeout(10);
  assert.equal(children.length, 1);
  voice.setPlayback(false);
  await setTimeout(10);
  assert.equal(children.length, 2);
  voice.setPlayback(true);
  children[1].emitLine({ type: 'user-input', text: 'VA 播放的声音' });
  assert.equal(children[1].kill.mock.callCount(), 1);
  voice.setPlayback(false);
  await setTimeout(10);
  assert.equal(children.length, 3);
  voice.stop();
  children[2].emitLine({ type: 'user-input', text: '停止之后的结果' });
  await setTimeout(10);
  assert.equal(children.length, 3);
  assert.equal(voice.state().enabled, false);
  assert.equal(sent.length, 1);
});

test('VA stops listening when the bound Agent changes and reports native microphone errors', async t => {
  const { voice, children } = fixture(t, async () => {
    throw new ControlError('AGENT_SESSION_CHANGED', '会话已变更');
  });
  const target = { key: 'selected-agent', sessionId: 'selected-session' };
  voice.start(target);
  children[0].emitLine({ type: 'user-input', text: '你好' });
  await setTimeout(10);
  assert.equal(voice.state().enabled, false);
  assert.equal(voice.state().problem, '会话已变更');
  assert.equal(children.length, 1);
  voice.start(target);
  children[1].emitLine({ type: 'error', message: '没有麦克风权限' });
  assert.equal(voice.state().problem, '没有麦克风权限');
  assert.equal(voice.state().enabled, false);
});

test('VA stops listening until the DeepSeek desktop bridge has been restarted', async t => {
  const { voice, children } = fixture(t, async () => {
    throw new ControlError('DEEPSEEK_RESTART', '请重新打开 DeepSeek Harness。');
  });
  voice.start({ key: 'deepseekharness', sessionId: 'bound-session' });
  children[0].emitLine({ type: 'user-input', text: '测试' });
  await setTimeout(10);
  assert.equal(voice.state().enabled, false);
  assert.equal(voice.state().problem, '请重新打开 DeepSeek Harness。');
  assert.equal(children.length, 1);
});

test('stopping during a send discards the old result before listening to a new binding', async t => {
  const previous = { key: 'claude', sessionId: 'old-session' };
  const next = { key: 'codex', sessionId: 'new-session' };
  const firstSend = Promise.withResolvers();
  const sent = [];
  const { voice, children } = fixture(t, (text, target) => {
    sent.push([text, target]);
    return target === previous ? firstSend.promise : Promise.resolve();
  });
  voice.start(previous);
  children[0].emitLine({ type: 'user-input', text: '旧会话中的消息' });
  voice.stop();
  assert.equal(voice.state().text, '');
  voice.start(next);
  assert.equal(children.length, 1);

  firstSend.reject(new ControlError('AGENT_BUSY', '旧会话的错误'));
  await setTimeout(10);
  assert.equal(children.length, 2);
  assert.equal(voice.state().problem, '');
  children[0].emitLine({ type: 'user-input', text: '过期的转写结果' });
  children[1].emitLine({ type: 'user-input', text: '新会话中的消息' });
  assert.deepEqual(sent, [
    ['旧会话中的消息', previous],
    ['新会话中的消息', next],
  ]);
});

test('a busy Agent reports the failure and accepts the next utterance without retrying the old one', async t => {
  const sent = [];
  const target = { key: 'claude', sessionId: 'current-session' };
  const { voice, children } = fixture(t, async text => {
    sent.push(text);
    if (sent.length === 1) throw new ControlError('AGENT_BUSY', 'Agent 正在回复');
  });
  voice.start(target);
  children[0].emitLine({ type: 'user-input', text: '第一句话' });
  await setTimeout(10);
  assert.equal(voice.state().enabled, true);
  assert.equal(voice.state().problem, 'Agent 正在回复');
  assert.equal(children.length, 2);
  assert.deepEqual(sent, ['第一句话']);
  children[1].emitLine({ type: 'user-input', text: '第二句话' });
  assert.equal(voice.state().problem, '');
  assert.deepEqual(sent, ['第一句话', '第二句话']);
});

test('unexpected microphone process errors and exits end listening until manually restarted', async t => {
  const { voice, children } = fixture(t, () => assert.fail('process error sent a message'));
  const target = { key: 'claude', sessionId: 'current-session' };
  voice.start(target);
  voice.start(target);
  const [first] = children;
  assert.equal(children.length, 1);
  first.emit('error', new Error('fixture spawn error'));
  assert.equal(voice.state().enabled, false);
  assert.match(voice.state().problem, /无法启动/);
  assert.equal(first.stdin.destroyed, true);
  assert.equal(first.kill.mock.callCount(), 1);
  first.emit('close', 1);
  assert.match(voice.state().problem, /无法启动/);
  await setTimeout(10);
  assert.equal(children.length, 1);
  voice.start(target);
  children[1].emit('close', 0);
  assert.equal(voice.state().enabled, false);
  assert.match(voice.state().problem, /已结束/);
});

test('VA ignores malformed helper output and sends a bounded, well-formed transcript', async t => {
  const sent = [];
  const { voice, children } = fixture(t, async text => { sent.push(text); });
  const target = { key: 'claude', sessionId: 'current-session' };
  voice.setPlayback(true);
  voice.start(target);
  assert.equal(children.length, 0);
  voice.setPlayback(false);
  await setTimeout(10);
  const [helper] = children;
  helper.stdout.write('not JSON\n');
  helper.emitLine(null);
  helper.emitLine({ type: 'user-input', text: 123 });
  helper.emitLine({ type: 'loading', message: '正在下载语音识别资源' });
  assert.equal(voice.state().message, '正在下载语音识别资源');
  assert.deepEqual(sent, []);
  helper.emitLine({ type: 'user-input', text: '字'.repeat(1999) + '😀后续文字' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].length, 2000);
  assert.equal(sent[0].isWellFormed(), true);
});

test('name gate ignores unrelated speech during playback and consumes a standalone wake exactly once', async t => {
  const sent = [];
  const interrupt = t.mock.fn();
  const { voice, children } = fixture(t, async text => sent.push(text), {
    capture: { start: async () => true, stop() {} }, interrupt,
  });
  voice.start({ sessionId: 'local' }, { wakeName: '星神' });
  const [mic] = children;
  const say = text => mic.emitLine({ type: 'user-input', text });
  mic.emitLine({ type: 'ready' });
  await setTimeout(0);
  voice.setPlayback(true, '我在读书');
  mic.emitLine({ type: 'user-partial', text: '另一位同事' });
  say('请小雪停下来');
  assert.equal(interrupt.mock.callCount(), 0);
  assert.equal(voice.state().text, '');
  say('星神，暂停');
  assert.equal(interrupt.mock.callCount(), 1);
  voice.setPlayback(false);
  await setTimeout(0);
  say('嘿，星神！');
  assert.equal(voice.state().awaitingCommand, true);
  say('帮我看看');
  await setTimeout(0);
  say('旁边的人说话');
  assert.deepEqual(sent, ['暂停', '帮我看看']);
  assert.equal(voice.state().awaitingCommand, false);
  say('星神');
  voice.stop();
  assert.equal(voice.state().wakeName, undefined);
});

test('fallback one-shot recognition restarts after ignored speech and a standalone name', async t => {
  const sent = [];
  const { voice, children } = fixture(t, async text => sent.push(text));
  voice.start({ sessionId: 'bound' }, { wakeName: '小雪' });
  for (const text of ['今天很忙', '小雪']) {
    const count = children.length;
    children.at(-1).emitLine({ type: 'user-input', text });
    for (let i = 0; i < 40 && children.length === count; i++) await setTimeout(5);
    assert.equal(children.length, count + 1);
  }
  children.at(-1).emitLine({ type: 'user-input', text: '运行测试' });
  assert.deepEqual(sent, ['运行测试']);
});

test('name wake expires after eight seconds and never forwards late speech', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { voice, children } = fixture(t, () => assert.fail('expired wake forwarded text'), {
    capture: { start: async () => true, stop() {} }, interrupt() {},
  });
  voice.start({ sessionId: 'a' }, { wakeName: '星神' });
  const [mic] = children;
  mic.emitLine({ type: 'ready' });
  await Promise.resolve();
  mic.emitLine({ type: 'user-input', text: '星神' });
  assert.equal(voice.state().awaitingCommand, true);
  t.mock.timers.tick(8000);
  assert.equal(voice.state().awaitingCommand, false);
  mic.emitLine({ type: 'user-input', text: '旁边的谈话' });
  assert.equal(voice.state().text, '');
});

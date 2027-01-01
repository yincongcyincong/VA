import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { createAgentVoice } from '../desktop/agent-voice.js';
import { groupStopRequest } from '../desktop/group-chat.js';
import { createSpeechEcho } from '../desktop/speech-echo.js';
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

test('a microphone ignores its scene partner but accepts a new instruction during the line', async t => {
  const sent = [];
  const interrupt = t.mock.fn();
  const capture = { start: t.mock.fn(async () => true), stop: t.mock.fn() };
  const { voice, children } = fixture(t, async text => sent.push(text), { capture, interrupt, hasPendingSpeech: () => true });
  voice.start({ sessionId: 'bound' });
  const [mic] = children;
  mic.emitLine({ type: 'ready' });
  await setTimeout(0);
  voice.setPeerLine('森林里有一盏灯。');
  mic.emitLine({ type: 'user-partial', text: '森林里' });
  mic.emitLine({ type: 'user-input', text: '森林里有一盏灯' });
  assert.equal(interrupt.mock.callCount(), 0);
  mic.emitLine({ type: 'user-input', text: '等一下换个故事' });
  assert.equal(interrupt.mock.callCount(), 1);
  assert.deepEqual(sent, ['等一下换个故事']);
});

test('late, joined and slightly mistranscribed actor lines never trigger wake, stop or a new agent turn', async t => {
  const sent = [], interrupt = t.mock.fn();
  const { voice, children } = fixture(t, async text => sent.push(text), {
    capture: { start: async () => true, stop() {} }, interrupt, hasPendingSpeech: () => true,
    stopGroup: groupStopRequest,
  });
  voice.start({ sessionId: 'bound' });
  const [mic] = children;
  mic.emitLine({ type: 'ready' });
  await setTimeout(0);
  voice.setPeerLine('小蝶，我们去森林里找小兔吧。');
  mic.emitLine({ type:'user-partial', text:'小碟' });
  voice.setPeerLine();
  voice.setPeerLine('好的，大家都停下！');
  mic.emitLine({ type:'user-input', text:'小碟我们去森林找小兔吧' });
  mic.emitLine({ type:'user-input', text:'找小兔吧好的大家' });
  voice.setPeerLine();
  voice.setPlayback(true, '先看看地图。');
  mic.emitLine({ type:'user-input', text:'大家都停下' });
  mic.emitLine({ type:'user-partial', text:'都停下先看看地图' });
  voice.setPlayback(false);
  voice.setPeerLine('看见那条河了吗？');
  mic.emitLine({ type:'user-input', text:'看看地图看见那条河了吗' });
  assert.equal(interrupt.mock.callCount(), 0);
  assert.deepEqual(sent, []);
  mic.emitLine({ type:'user-input', text:'换个故事，讲讲海边吧' });
  assert.equal(interrupt.mock.callCount(), 1);
  assert.deepEqual(sent, ['换个故事，讲讲海边吧']);
});

test('a mistranscribed handoff between peers leaves the microphone open for stops and new requests', async t => {
  const sent = [], interrupt = t.mock.fn();
  const { voice, children } = fixture(t, async text => sent.push(text), {
    capture: { start: async () => true, stop() {} }, interrupt, hasPendingSpeech: () => true,
    stopGroup: groupStopRequest,
  });
  voice.start({ sessionId: 'bound' });
  const [mic] = children;
  mic.emitLine({ type: 'ready' });
  await setTimeout(0);
  voice.setPeerLine('我是乐迪，每时每刻，准时送达！');
  voice.setPeerLine();
  voice.setPeerLine('我是小爱，我就是救援飞侠！');
  mic.emitLine({ type: 'user-partial', text: '我是乐迪每时每刻准时送拿我是乔安' });
  assert.equal(interrupt.mock.callCount(), 0);
  mic.emitLine({ type: 'user-input', text: '我是乐迪每时每刻准时送拿我是乔安我' });
  assert.equal(interrupt.mock.callCount(), 0);
  assert.deepEqual(sent, []);
  mic.emitLine({ type: 'user-input', text: '都停下' });
  assert.equal(interrupt.mock.callCount(), 1);
  assert.deepEqual(sent, []);
  mic.emitLine({ type: 'user-partial', text: '等等' });
  assert.equal(interrupt.mock.callCount(), 2);
  mic.emitLine({ type: 'user-input', text: '等等，换个故事' });
  assert.deepEqual(sent, ['等等，换个故事']);
});

test('extra phonetic tolerance requires two recent peer lines and does not absorb a different ending', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 12000 });
  const echo = createSpeechEcho(5000);
  const first = '我是乐迪每时每刻准时送达', second = '我是小爱我就是救援飞侠';
  const heard = '我是乐迪每时每刻准时送拿我是乔安';
  echo.update('peer', first + second);
  assert.equal(echo.matches(heard), false);
  echo.update('peer', first);
  echo.update('peer', second);
  assert.equal(echo.matches(heard), true);
  assert.equal(echo.matches(heard, true), false);
  assert.equal(echo.matches('我是乐迪每时每刻准时送拿我是用户'), false);
  assert.equal(echo.matches('我是乐迪每时每刻准时送达换个故事'), false);
  t.mock.timers.tick(5001);
  assert.equal(echo.matches(heard), false);
});

test('peer wake echoes expire and never consume an unrelated user stop', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 12000 });
  const interrupt = t.mock.fn(), sent = [];
  const { voice, children } = fixture(t, async text => sent.push(text), {
    capture: { start: async () => true, stop() {} }, interrupt, hasPendingSpeech: () => true,
    stopGroup: groupStopRequest,
  });
  voice.start({ sessionId: 'bound' }, {wakeName:'小蝶'});
  const [mic] = children;
  mic.emitLine({type:'ready'});
  await setTimeout(0);
  voice.setPeerLine('小蝶，讲个故事吧。');
  voice.setPeerLine('大家都听一下。');
  mic.emitLine({type:'user-input',text:'小碟'});
  mic.emitLine({type:'user-input',text:'小蝶，讲个故事吧'});
  assert.equal(interrupt.mock.callCount(), 0);
  assert.equal(voice.state().awaitingCommand, false);
  mic.emitLine({type:'user-input',text:'大家都停一下'});
  assert.equal(interrupt.mock.callCount(), 1);
  assert.deepEqual(sent, []);
  voice.setPeerLine();
  t.mock.timers.tick(5001);
  mic.emitLine({type:'user-input',text:'小蝶，讲个故事吧'});
  assert.deepEqual(sent, ['讲个故事吧']);
});

test('a group stop bypasses name wake, discards unresolved input and never reaches an agent', async t => {
  const interrupt = t.mock.fn();
  const route = Promise.withResolvers();
  const sent = [];
  const { voice, children } = fixture(t, async text => sent.push(text), {
    capture: { start: async () => true, stop() {} }, interrupt, hasPendingSpeech: () => true,
    stopGroup: groupStopRequest, resolveAddress: () => route.promise,
  });
  voice.start({ sessionId: 'bound' }, { wakeName: '小蝶' });
  const [mic] = children;
  mic.emitLine({ type: 'ready' });
  await setTimeout(0);
  voice.setPeerLine('别说了，我们走吧。');
  mic.emitLine({ type: 'user-input', text: '别说了' });
  assert.equal(interrupt.mock.callCount(), 0);
  mic.emitLine({ type: 'user-input', text: '小蝶，接着讲' });
  await setTimeout(0);
  mic.emitLine({ type: 'user-partial', text: '都停下' });
  assert.equal(interrupt.mock.callCount(), 1);
  mic.emitLine({ type: 'user-input', text: '都停下！' });
  route.resolve({ text: '接着讲' });
  await setTimeout(0);
  assert.equal(interrupt.mock.callCount(), 1);
  assert.equal(voice.state().interrupting, false);
  assert.deepEqual(sent, []);
  assert.equal(groupStopRequest('别停止群聊'), false);
  assert.equal(groupStopRequest('大家都停一下。'), true);
});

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

test('a new utterance discards queued audio even before playback, after the wake gate', async t => {
  const interrupt = t.mock.fn();
  const sent = [];
  const { voice, children } = fixture(t, async text => sent.push(text), {
    capture: { start: async () => true, stop() {} }, interrupt, hasPendingSpeech: () => true,
  });
  voice.start({ sessionId: 'local' }, { wakeName: '小蝶' });
  const [mic] = children;
  mic.emitLine({ type: 'ready' });
  await Promise.resolve();
  mic.emitLine({ type: 'user-input', text: '无关对话' });
  assert.equal(interrupt.mock.callCount(), 0);
  mic.emitLine({ type: 'user-partial', text: '小蝶，等等' });
  assert.equal(interrupt.mock.callCount(), 1);
  mic.emitLine({ type: 'user-input', text: '小蝶，等等，换个问题' });
  assert.equal(interrupt.mock.callCount(), 1);
  assert.deepEqual(sent, ['等等,换个问题']);
});

test('voice turns supersede pending narration while serializing sends to the same session', async t => {
  const first = Promise.withResolvers();
  const sends = [];
  const { voice, children } = fixture(t, (text, target, signal) => {
    sends.push({ text, target, signal });
    if (sends.length === 1) return first.promise;
  }, { capture: { start: async () => true, stop() {} }, interrupt() {} });
  const session = { sessionId: 'bound' };
  voice.start(session);
  const [mic] = children;
  mic.emitLine({ type: 'ready' });
  await Promise.resolve();
  mic.emitLine({ type: 'user-input', text: '第一题' });
  assert.equal(sends[0].signal.aborted, false);
  mic.emitLine({ type: 'user-partial', text: '换题' });
  assert.equal(sends[0].signal.aborted, true);
  mic.emitLine({ type: 'user-input', text: '换题' });
  mic.emitLine({ type: 'user-input', text: '换成最后一题' });
  assert.equal(sends.length, 1);
  first.resolve();
  await setTimeout(0);
  assert.deepEqual(sends.map(x => x.text), ['第一题', '换成最后一题']);
  assert.equal(sends[1].target, session);
  assert.equal(sends[1].signal.aborted, false);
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

test('repeated speech service interruptions back off and restore barge-in on the same session', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sent = [], interrupt = t.mock.fn();
  const capture = { start: async () => true, stop() {} };
  const { voice, children } = fixture(t, async (text, session) => sent.push([text, session]),
    { capture, interrupt, resumeDelay: 450 });
  const target = { sessionId: 'bound' };
  voice.start(target, { language: 'zh-CN', wakeName: '小蝶' });
  const failed = { type: 'error', message: '识别已中断', retryable: true };
  for (const delay of [450, 900, 1800, 3600, 7200, 14400, 28800, 30000, 30000]) {
    const mic = children.at(-1);
    mic.emitLine({ type: 'ready' });
    await Promise.resolve();
    mic.emitLine(failed);
    mic.emit('close', 1);
    assert.equal(voice.state().enabled, true);
    assert.equal(voice.state().canInterrupt, false);
    t.mock.timers.tick(delay - 1);
    assert.equal(children.at(-1), mic);
    t.mock.timers.tick(1);
    assert.notEqual(children.at(-1), mic);
    assert.deepEqual(children.at(-1).args, ['--agent-pcm', '--language', 'zh-CN']);
  }
  const recovered = children.at(-1);
  recovered.emitLine({ type: 'ready' });
  await Promise.resolve();
  assert.equal(voice.state().canInterrupt, true);
  voice.setPlayback(true, '我在朗读');
  recovered.emitLine({ type: 'user-partial', text: '小蝶，等一下' });
  recovered.emitLine({ type: 'user-input', text: '小蝶，等一下' });
  await Promise.resolve();
  assert.equal(interrupt.mock.callCount(), 1);
  assert.deepEqual(sent, [['等一下', target]]);
  recovered.emit('close', 1);
  t.mock.timers.tick(450);
  assert.notEqual(children.at(-1), recovered);
  const last = children.at(-1);
  last.emitLine(failed);
  voice.stop();
  t.mock.timers.tick(60000);
  assert.equal(voice.state().enabled, false);
  assert.equal(children.at(-1), last);
});

test('capture loss retries PCM at a turn boundary without cutting off the fallback microphone', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const capture = { start: async () => true, stop() {} };
  const sent = [];
  const { voice, children } = fixture(t, async text => sent.push(text), { capture });
  voice.start({ sessionId: 'local' });
  children[0].emitLine({ type: 'ready' });
  await Promise.resolve();
  voice.captureLost(1);
  assert.deepEqual(children[1].args, ['--agent-microphone']);
  children[1].emitLine({ type: 'ready', continuous: true });
  t.mock.timers.tick(31000);
  assert.equal(children[1].kill.mock.callCount(), 0);
  children[1].emitLine({ type: 'user-input', text: '继续' });
  await Promise.resolve();
  t.mock.timers.tick(1);
  assert.deepEqual(sent, ['继续']);
  assert.deepEqual(children[2].args, ['--agent-pcm']);
  children[2].emitLine({ type: 'ready' });
  await Promise.resolve();
  assert.equal(voice.state().canInterrupt, true);
  children[2].emitLine({ type: 'error', retryable: false, message: '权限已撤销' });
  assert.equal(voice.state().enabled, false);
  assert.equal(voice.state().problem, '权限已撤销');
});

test('a recovered microphone can interrupt an outstanding request before it replies', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const first = Promise.withResolvers();
  const sent = [];
  const { voice, children } = fixture(t, (text, target, signal) => {
    sent.push({ text, signal });
    if (sent.length === 1) return first.promise;
  }, { capture: { start: async () => true, stop() {} } });
  voice.start({ sessionId: 'bound' });
  children[0].emitLine({ type: 'ready' });
  await Promise.resolve();
  children[0].emitLine({ type: 'user-input', text: '第一个问题' });
  children[0].emit('error', new Error('microphone disconnected'));
  t.mock.timers.tick(1);
  children[1].emitLine({ type: 'ready' });
  await Promise.resolve();
  children[1].emitLine({ type: 'user-input', text: '换个问题' });
  assert.equal(sent[0].signal.aborted, true);
  first.resolve();
  await Promise.resolve();
  assert.deepEqual(sent.map(item => item.text), ['第一个问题', '换个问题']);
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

test('DeepSeek bridge downtime keeps the same microphone binding and permits interruption after recovery', async t => {
  const target = { key: 'deepseekharness', sessionId: 'bound-session' };
  const interrupt = t.mock.fn();
  const sent = [];
  const { voice, children } = fixture(t, async (text, recipient) => {
    sent.push([text, recipient]);
    if (sent.length === 1) throw new ControlError('DEEPSEEK_RESTART', '桥接暂不可用');
  }, { capture: { start: async () => true, stop() {} }, interrupt });
  voice.start(target);
  children[0].emitLine({ type: 'ready' });
  await setTimeout(0);
  children[0].emitLine({ type: 'user-input', text: '第一次' });
  await setTimeout(0);
  assert.equal(voice.state().enabled, true);
  assert.equal(voice.state().problem, '桥接暂不可用');
  assert.doesNotMatch(voice.state().message, /正在发送/);
  children[0].emitLine({ type: 'user-input', text: '第二次' });
  await setTimeout(0);
  assert.equal(voice.state().problem, '');
  voice.setPlayback(true, '第二条的回复');
  children[0].emitLine({ type: 'user-partial', text: '换个话题' });
  assert.equal(interrupt.mock.callCount(), 1);
  assert.deepEqual(sent, [['第一次', target], ['第二次', target]]);
  assert.equal(children.length, 1);
});

test('stopping during a send discards the old result before listening to a new binding', async t => {
  const previous = { key: 'claude', sessionId: 'old-session' };
  const next = { key: 'codex', sessionId: 'new-session' };
  const firstSend = Promise.withResolvers();
  const sent = [];
  let firstSignal;
  const { voice, children } = fixture(t, (text, target, signal) => {
    firstSignal ??= signal;
    sent.push([text, target]);
    return target === previous ? firstSend.promise : Promise.resolve();
  });
  voice.start(previous);
  children[0].emitLine({ type: 'user-input', text: '旧会话中的消息' });
  voice.stop();
  assert.equal(firstSignal.aborted, true);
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

test('continuous turn-taking keeps the same microphone between a name and an immediate command', async t => {
  const sent = [];
  const { voice, children } = fixture(t, async text => sent.push(text));
  voice.start({ sessionId: 'bound' }, { wakeName: '小蝶' });
  const [mic] = children;
  const say = text => mic.emitLine({ type: 'user-input', text });
  mic.emitLine({ type: 'ready', continuous: true });
  say('小杰，查天气');
  assert.match(voice.state().message, /未发送/);
  assert.equal(voice.state().text, '');
  say('小碟，');
  assert.equal(voice.state().awaitingCommand, true);
  assert.equal(mic.kill.mock.callCount(), 0);
  say('帮我看看今天的天气');
  say('无关的话');
  assert.deepEqual(sent, ['帮我看看今天的天气']);
  assert.equal(voice.state().awaitingCommand, false);
  assert.equal(mic.kill.mock.callCount(), 1);
});

test('starting during peer speech waits for quiet and stopping cancels automatic resume', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let peer = true;
  const { voice, children } = fixture(t, assert.fail, { peerSpeaking: () => peer });
  voice.start({ sessionId: 'local' });
  assert.equal(voice.state().enabled, true);
  assert.match(voice.state().message, /其他角色/);
  assert.equal(children.length, 0);
  peer = false;
  t.mock.timers.tick(100);
  t.mock.timers.tick(1);
  assert.equal(children.length, 1);
  peer = true;
  children[0].emitLine({ type: 'user-input', text: '其他角色的回复' });
  assert.equal(children[0].kill.mock.callCount(), 1);
  voice.stop();
  peer = false;
  t.mock.timers.tick(1000);
  assert.equal(children.length, 1);
  assert.equal(voice.state().enabled, false);
});

for (const wakeName of [undefined, '小蝶']) {
  test('peer playback invalidates delayed transcripts before our turn, wake name: ' + wakeName, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    let peer = false;
    const interrupt = t.mock.fn(), sent = [];
    const capture = { start: async () => true, stop: t.mock.fn() };
    const { voice, children } = fixture(t, async text => sent.push(text), {
      peerSpeaking: () => peer, capture, interrupt, resumeDelay: 450,
    });
    voice.start({ sessionId: 'local' }, { wakeName });
    const [old] = children;
    old.emitLine({ type: 'ready' });
    await Promise.resolve();
    if (wakeName) old.emitLine({ type: 'user-input', text: wakeName });
    peer = true;
    t.mock.timers.tick(100);
    assert.equal(old.kill.mock.callCount(), 1);
    assert.equal(capture.stop.mock.calls[0].arguments[0], 1);
    assert.ok(!voice.state().awaitingCommand);
    assert.equal(voice.state().canInterrupt, false);
    peer = false;
    voice.setPlayback(true, '我也有一句回复');
    t.mock.timers.tick(100);
    t.mock.timers.tick(350);
    assert.equal(children.length, 1);
    t.mock.timers.tick(100);
    children[1].emitLine({ type: 'ready' });
    await Promise.resolve();
    t.mock.timers.tick(300);
    old.emitLine({ type: 'user-partial', text: '小蝶，听我说' });
    old.emitLine({ type: 'user-input', text: '小蝶，听我说' });
    old.emit('close');
    assert.equal(interrupt.mock.callCount(), 0);
    assert.deepEqual(sent, []);
    assert.equal(voice.state().canInterrupt, true);
    children[1].emitLine({ type: 'user-input', text: wakeName ? '小蝶，新的问题' : '新的问题' });
    assert.equal(interrupt.mock.callCount(), 1);
    assert.deepEqual(sent, ['新的问题']);
  });
}

test('one breath name and request is sent once without the name', async t => {
  const sent = [];
  const { voice, children } = fixture(t, async text => sent.push(text), {
    capture: { start: async () => true, stop() {} }, interrupt() {},
  });
  voice.start({ sessionId: 'bound' }, { wakeName: '小蝶' });
  const [mic] = children;
  mic.emitLine({ type: 'ready' });
  await setTimeout(0);
  mic.emitLine({ type: 'user-partial', text: '小蝶，帮我' });
  mic.emitLine({ type: 'user-input', text: '小碟，帮我看看今天的天气' });
  await setTimeout(0);
  mic.emitLine({ type: 'user-input', text: '旁边的对话' });
  assert.deepEqual(sent, ['帮我看看今天的天气']);
  assert.equal(voice.state().awaitingCommand, false);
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

test('near-sounding peer fragments do not interrupt, but a new request still interrupts mid-line', async t => {
  const sent = [], interrupt = t.mock.fn();
  const { voice, children } = fixture(t, async text => sent.push(text), {
    capture: { start: async () => true, stop() {} }, interrupt, hasPendingSpeech: () => true,
    stopGroup: groupStopRequest,
  });
  voice.start({ sessionId: 'bound' });
  const [mic] = children;
  mic.emitLine({ type: 'ready' });
  await setTimeout(0);
  voice.setPeerLine('哎哟哟，来啦来啦——肥牛串趁热，我开动啦！');
  for (const text of ['哎呦', '哎呦呦', '哎呦呦来啦来啦']) {
    mic.emitLine({ type: 'user-partial', text });
    assert.equal(interrupt.mock.callCount(), 0, text);
  }
  mic.emitLine({ type: 'user-input', text: '哎呦呦' });
  voice.setPeerLine('杜兵警员收到！');
  mic.emitLine({ type: 'user-input', text: '杜宾警员' });
  mic.emitLine({ type: 'user-input', text: '哎呦呦' });
  assert.equal(interrupt.mock.callCount(), 0);
  assert.deepEqual(sent, []);
  mic.emitLine({ type: 'user-partial', text: '等等' });
  assert.equal(interrupt.mock.callCount(), 1);
  mic.emitLine({ type: 'user-input', text: '等等，换个话题' });
  assert.deepEqual(sent, ['等等，换个话题']);
});

test('similar-sounding speech does not swallow a stop command or a changed request', async t => {
  const sent = [], interrupt = t.mock.fn();
  const { voice, children } = fixture(t, async text => sent.push(text), {
    capture: { start: async () => true, stop() {} }, interrupt, hasPendingSpeech: () => true,
    stopGroup: groupStopRequest,
  });
  voice.start({ sessionId: 'bound' });
  const [mic] = children;
  mic.emitLine({ type: 'ready' });
  await setTimeout(0);
  voice.setPeerLine('都挺好。哎哟哟，来啦来啦！');
  mic.emitLine({ type: 'user-input', text: '都停下' });
  assert.equal(interrupt.mock.callCount(), 1);
  assert.deepEqual(sent, []);
  mic.emitLine({ type: 'user-input', text: '哎呦呦，别吃了' });
  assert.deepEqual(sent, ['哎呦呦，别吃了']);
});

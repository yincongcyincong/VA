import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { windowsRecognition } from '../desktop/windows-recognition.js';

test('shared recognition migrates legacy caption settings and SenseVoice microphone sends one utterance', async t => {
  const settings = windowsRecognition(null, { recognitionEngine: 'sensevoice', recognitionPython: 'python.exe', recognitionModelDirectory: 'model' });
  assert.deepEqual(settings, { engine: 'sensevoice', python: 'python.exe', modelDirectory: 'model' });
  assert.equal(windowsRecognition({ engine: 'system' }, { recognitionEngine: 'sensevoice' }).engine, 'system');
  const sent = [], children = [];
  const voice = createWindowsAgentVoice({ senseVoiceScript: 'worker.py', captureBinary: 'capture.exe', resumeDelay: 1000,
    send: async (text, target) => sent.push([text, target]), onState: () => {},
    launch: (program, args, options) => {
      assert.equal(program, 'python.exe');
      assert.deepEqual(args, ['-I', '-u', '-X', 'utf8', 'worker.py', 'model', '--capture', 'capture.exe', '--microphone']);
      assert.equal(options.windowsHide, true);
      const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough();
      child.kill = t.mock.fn(); children.push(child); return child;
    },
  });
  t.after(() => { voice.stop(); for (const child of children) child.stdout.end(); });
  const target = { sessionId: 'bound' };
  voice.start(target, settings);
  const child = children[0];
  child.stdout.write(JSON.stringify({ type: 'user-input', text: '你好，智能体' }) + '\n');
  child.stdout.write(JSON.stringify({ type: 'user-input', text: '重复消息' }) + '\n');
  assert.deepEqual(sent, [['你好，智能体', target]]);
  assert.equal(child.kill.mock.callCount(), 1);
  voice.stop();
  await setTimeout(5);
  assert.equal(children.length, 1);
});
import { setTimeout } from 'node:timers/promises';
import { createWindowsAgentVoice, launchWindowsAgentVoice } from '../desktop/windows-agent-voice.js';

test('Windows routes echo-cancelled PCM to the selected recognizer and keeps the legacy capture on fallback', async t => {
  for (const settings of [{ engine: 'system' }, { engine: 'sensevoice', python: 'python.exe', modelDirectory: 'model' }]) {
    const children = [];
    const voice = createWindowsAgentVoice({
      senseVoiceScript: 'worker.py', captureBinary: 'capture.exe',
      capture: { start: async () => false, stop() {} },
      interrupt: () => assert.fail('no barge-in without echo cancellation'),
      send: () => assert.fail('no transcript expected'),
      onState() {},
      launch(program, args, options) {
        assert.equal(options.windowsHide, true);
        const child = new EventEmitter();
        child.stdin = new PassThrough();
        child.stdout = new PassThrough();
        child.kill = t.mock.fn();
        children.push({ child, program, args });
        return child;
      },
    });
    t.after(() => {
      voice.stop();
      for (const { child } of children) child.stdout.end();
    });
    voice.start({ sessionId: 'bound' }, settings);
    const [first] = children;
    assert.equal(first.program, settings.python || 'capture.exe');
    assert.equal(first.args.at(-1), '--agent-pcm');
    first.child.stdout.write('{"type":"ready"}\n');
    await setTimeout(0);
    assert.equal(first.child.kill.mock.callCount(), 1);
    assert.equal(voice.state().canInterrupt, false);
    if (settings.engine === 'sensevoice') {
      assert.deepEqual(children[1].args.slice(-3), ['--capture', 'capture.exe', '--microphone']);
    } else {
      assert.match(children[1].program, /powershell\.exe$/);
    }
  }
});

function fixture(t, send = async () => {}) {
  const children = [];
  const states = [];
  const voice = createWindowsAgentVoice({
    send, onState: state => states.push(state), resumeDelay: 1,
    launch(file, args, options) {
      assert.match(file, /WindowsPowerShell.*powershell\.exe$/);
      assert.equal(options.windowsHide, true);
      assert.deepEqual(options.stdio, ['pipe', 'pipe', 'ignore']);
      assert.equal(args[args.length - 2], '-EncodedCommand');
      const script = Buffer.from(args.at(-1), 'base64').toString('utf16le');
      assert.match(script, /SpeechRecognitionEngine/);
      assert.doesNotMatch(script, /va-doubao-captions/);
      const child = new EventEmitter();
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.kill = t.mock.fn();
      child.emitLine = value => child.stdout.write(JSON.stringify(value) + '\n');
      children.push(child);
      return child;
    },
  });
  t.after(() => {
    voice.stop();
    for (const child of children) child.stdout.end();
  });
  return { voice, children, states };
}

test('Windows final transcripts reach the selected session once, with playback pause and resume', async t => {
  const sent = [];
  const pending = Promise.withResolvers();
  const { voice, children } = fixture(t, (text, target) => {
    sent.push({ text, target });
    return pending.promise;
  });
  const target = { key: 'codex', sessionId: 'bound-session' };
  voice.start(target);
  const [first] = children;
  first.emitLine({ type: 'ready', message: '正在监听 Windows 麦克风（zh-CN）' });
  assert.match(voice.state().message, /Windows.*zh-CN/);
  first.stdout.write('malformed output\n');
  first.emitLine({ type: 'user-input', text: '   ' });
  first.emitLine({ type: 'user-input', text: '  中文语音  ' });
  first.emitLine({ type: 'user-input', text: '重复结果' });
  assert.deepEqual(sent, [{ text: '中文语音', target }]);
  assert.equal(first.kill.mock.callCount(), 1);
  assert.equal(first.stdin.destroyed, true);
  voice.setPlayback(true);
  pending.resolve();
  await setTimeout(15);
  assert.equal(children.length, 1);
  voice.setPlayback(false);
  await setTimeout(15);
  assert.equal(children.length, 2);
  voice.stop();
  children[1].emitLine({ type: 'user-input', text: '停止之后' });
  await setTimeout(15);
  assert.equal(children.length, 2);
  assert.equal(sent.length, 1);
});

test('Windows helper failures report their cause and do not restart automatically', async t => {
  const { voice, children } = fixture(t, () => assert.fail('error must not send'));
  const target = { key: 'codex', sessionId: 'bound-session' };
  voice.start(target);
  children[0].emitLine({ type: 'error', message: '请安装语音识别组件' });
  assert.equal(voice.state().enabled, false);
  assert.equal(voice.state().problem, '请安装语音识别组件');
  children[0].emit('close', 1);
  await setTimeout(15);
  assert.equal(children.length, 1);
  assert.equal(voice.state().problem, '请安装语音识别组件');
  voice.start(target);
  children[1].emit('error', new Error('PowerShell missing'));
  assert.equal(voice.state().enabled, false);
  assert.match(voice.state().problem, /无法启动/);
});

test('Windows changed bindings discard pending recognition and old send failures', async t => {
  const pending = Promise.withResolvers();
  const oldTarget = { key: 'codex', sessionId: 'old' };
  const nextTarget = { key: 'codex', sessionId: 'next' };
  const sent = [];
  const { voice, children } = fixture(t, (text, target) => {
    sent.push([text, target]);
    return target === oldTarget ? pending.promise : Promise.resolve();
  });
  voice.start(oldTarget);
  children[0].emitLine({ type: 'user-input', text: '第一句' });
  voice.stop();
  voice.start(nextTarget);
  pending.reject(new Error('旧会话失败'));
  await setTimeout(15);
  assert.equal(voice.state().problem, '');
  children[0].emitLine({ type: 'user-input', text: '过期识别' });
  children[1].emitLine({ type: 'user-input', text: '第二句' });
  assert.deepEqual(sent, [['第一句', oldTarget], ['第二句', nextTarget]]);
});

test('Windows microphone keeps the same binding after a bridge outage without resending old speech', async t => {
  const sent = [];
  const { voice, children } = fixture(t, async (text, target) => {
    sent.push([text, target.sessionId]);
    if (sent.length === 1) throw Object.assign(new Error('请重新打开 DeepSeek Harness'), { code: 'DEEPSEEK_RESTART' });
  });
  voice.start({ key: 'deepseekharness', sessionId: 'bound-session' });
  children[0].emitLine({ type: 'user-input', text: '测试' });
  await setTimeout(15);
  assert.equal(voice.state().enabled, true);
  assert.match(voice.state().problem, /DeepSeek/);
  children[1].emitLine({ type: 'user-input', text: '下一句' });
  await setTimeout(0);
  assert.deepEqual(sent, [['测试', 'bound-session'], ['下一句', 'bound-session']]);
  assert.equal(voice.state().problem, '');
});

test('Windows recognizers recover after a runtime interruption and allow barge-in again', async t => {
  for (const engine of ['system', 'sensevoice']) {
    const children = [], sent = [], interrupt = t.mock.fn();
    const voice = createWindowsAgentVoice({
      captureBinary: 'capture.exe', senseVoiceScript: 'worker.py', resumeDelay: 1,
      capture: { start: async () => true, stop() {} }, interrupt,
      send: async text => sent.push(text), onState() {},
      launch(program, args) {
        assert.equal(args.at(-1), '--agent-pcm');
        const mic = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stdin: new PassThrough(), kill() {} });
        children.push(mic);
        return mic;
      },
    });
    t.after(() => { voice.stop(); for (const mic of children) mic.stdout.end(); });
    voice.start({ sessionId: 'bound' }, { engine, python: 'python.exe', modelDirectory: 'model' });
    children[0].stdout.write('{"type":"ready"}\n');
    await setTimeout(0);
    children[0].stdout.write('{"type":"error","message":"识别意外结束"}\n');
    children[0].emit('close', 1);
    await setTimeout(15);
    assert.equal(children.length, 2);
    children[1].stdout.write('{"type":"ready"}\n');
    await setTimeout(0);
    assert.equal(voice.state().canInterrupt, true);
    voice.setPlayback(true, '我在回答上一个问题');
    children[1].stdout.write('{"type":"user-input","text":"等一下，先听我说"}\n');
    assert.equal(interrupt.mock.callCount(), 1);
    assert.deepEqual(sent, ['等一下，先听我说']);
  }
});

test('Windows native helper can probe recognizers without opening the microphone',
  { skip: process.platform !== 'win32', timeout: 15_000 }, async t => {
    const child = launchWindowsAgentVoice({ probe: true });
    t.after(() => child.kill());
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', data => { output += data; });
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    assert.equal(code, 0, output);
    const result = JSON.parse(output);
    assert.equal(result.type, 'probe');
    assert.ok(Array.isArray(result.languages));
  });

test('Windows native helper explains missing recognizers before opening a microphone',
  { skip: process.platform !== 'win32', timeout: 15_000 }, async t => {
    const child = launchWindowsAgentVoice({ launch(file, args, options) {
      const source = Buffer.from(args.at(-1), 'base64').toString('utf16le');
      args[args.length - 1] = Buffer.from(source.replace(
        '$installed = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())',
        '$installed = @()'), 'utf16le').toString('base64');
      return spawn(file, args, options);
    } });
    t.after(() => child.kill());
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', data => { output += data; });
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    assert.equal(code, 1);
    const events = output.trim().split(/\r?\n/).map(line => JSON.parse(line));
    assert.equal(events.at(-1).type, 'error');
    assert.match(events.at(-1).message, /安装语音识别组件/);
    assert.ok(!events.some(event => event.type === 'ready'));
  });

test('Windows system and SenseVoice drop peer speech even when it includes the wake name', t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  for (const engine of ['system', 'sensevoice']) {
    const sent = [], children = [];
    let peer = false;
    const voice = createWindowsAgentVoice({ captureBinary: 'capture.exe', senseVoiceScript: 'worker.py',
      peerSpeaking: () => peer, send: async text => sent.push(text), onState() {},
      launch() {
        const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stdin: new PassThrough(), kill: t.mock.fn() });
        children.push(child);
        return child;
      } });
    t.after(() => { voice.stop(); for (const child of children) child.stdout.end(); });
    voice.start({ sessionId: 'bound' }, { wakeName: 'Luna', engine, python: 'python.exe', modelDirectory: 'model' });
    peer = true;
    t.mock.timers.tick(100);
    assert.equal(children[0].kill.mock.callCount(), 1);
    peer = false;
    t.mock.timers.tick(100);
    t.mock.timers.tick(450);
    children[0].stdout.write(JSON.stringify({ type: 'user-input', text: 'Luna, feedback' }) + '\n');
    children[1].stdout.write(JSON.stringify({ type: 'user-input', text: 'Luna, hello' }) + '\n');
    assert.deepEqual(sent, ['hello']);
    voice.stop();
  }
});

test('Windows system and SenseVoice support group interruption without a wake name during echo-cancelled playback', async t => {
  for (const engine of ['system', 'sensevoice']) {
    let mic;
    const interrupt = t.mock.fn();
    const voice = createWindowsAgentVoice({
      captureBinary: 'capture.exe', senseVoiceScript: 'worker.py',
      capture: { start: async () => true, stop() {} }, interrupt,
      stopGroup: text => text === '都停下', send: assert.fail, onState() {},
      launch() {
        mic = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stdin: new PassThrough(), kill() {} });
        return mic;
      },
    });
    t.after(() => { voice.stop(); mic.stdout.end(); });
    voice.start({ sessionId: 'bound' }, { wakeName: '小蝶', engine, python: 'python.exe', modelDirectory: 'model' });
    mic.stdout.write('{"type":"ready"}\n');
    await setTimeout(0);
    voice.setPeerLine('小蝶，快看那边的树。');
    voice.setPeerLine('好呀。');
    mic.stdout.write('{"type":"user-partial","text":"小碟"}\n');
    mic.stdout.write('{"type":"user-input","text":"小蝶快看那边的树好呀"}\n');
    assert.equal(interrupt.mock.callCount(), 0);
    voice.setPeerLine();
    voice.setPlayback(true, '先听我的建议。');
    mic.stdout.write('{"type":"user-input","text":"都停下"}\n');
    assert.equal(interrupt.mock.callCount(), 1);
  }
});

test('Windows system and SenseVoice pass name wake settings to the shared recognition gate', async t => {
  for (const engine of ['system', 'sensevoice']) {
    const sent = [];
    let child;
    const voice = createWindowsAgentVoice({ captureBinary: 'capture.exe', senseVoiceScript: 'worker.py',
      send: async text => sent.push(text), onState() {},
      launch() {
        child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stdin: new PassThrough(), kill() {} });
        return child;
      } });
    t.after(() => { voice.stop(); child.stdout.end(); });
    voice.start({ sessionId: 'bound' }, { wakeName: 'Luna', engine, python: 'python.exe', modelDirectory: 'model' });
    child.stdout.write(JSON.stringify({ type: 'user-input', text: 'Hey Luna, check my code' }) + '\n');
    assert.deepEqual(sent, ['check my code']);
    await setTimeout(0);
    voice.stop();
    voice.start({ sessionId: 'bound' }, { wakeName: '小蝶', engine, python: 'python.exe', modelDirectory: 'model' });
    child.stdout.write(JSON.stringify({ type: 'user-input', text: '小碟，帮我看看今天的天气' }) + '\n');
    assert.deepEqual(sent, ['check my code', '帮我看看今天的天气']);
  }
});

test('Windows filters peer interjections and joined lines without disabling open-mic barge-in', async t => {
  for (const engine of ['system', 'sensevoice']) {
    let mic;
    const interrupt = t.mock.fn(), sent = [];
    const voice = createWindowsAgentVoice({
      captureBinary: 'capture.exe', senseVoiceScript: 'worker.py',
      capture: { start: async () => true, stop() {} }, interrupt, hasPendingSpeech: () => true,
      send: async text => sent.push(text), onState() {},
      launch() {
        mic = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stdin: new PassThrough(), kill() {} });
        return mic;
      },
    });
    t.after(() => { voice.stop(); mic.stdout.end(); });
    voice.start({ sessionId: 'bound' }, { engine, python: 'python.exe', modelDirectory: 'model' });
    mic.stdout.write('{"type":"ready"}\n');
    await setTimeout(0);
    voice.setPeerLine('哎哟哟，来啦来啦！');
    mic.stdout.write('{"type":"user-partial","text":"哎呦"}\n');
    mic.stdout.write('{"type":"user-input","text":"哎呦呦"}\n');
    voice.setPeerLine('我是乐迪，每时每刻，准时送达！');
    voice.setPeerLine();
    voice.setPeerLine('我是小爱，我就是救援飞侠！');
    mic.stdout.write('{"type":"user-partial","text":"我是乐迪每时每刻准时送拿我是乔安"}\n');
    mic.stdout.write('{"type":"user-input","text":"我是乐迪每时每刻准时送拿我是乔安我"}\n');
    assert.equal(interrupt.mock.callCount(), 0);
    assert.deepEqual(sent, []);
    mic.stdout.write('{"type":"user-input","text":"等一下，先听我说"}\n');
    assert.equal(interrupt.mock.callCount(), 1);
    assert.deepEqual(sent, ['等一下，先听我说']);
  }
});

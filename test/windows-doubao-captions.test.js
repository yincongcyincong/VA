import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { createWindowsDoubaoCaptions, windowsCaptionAction, windowsCaptionRecognition } from '../desktop/windows-doubao-captions.js';
import { parseConfigCommand } from '../lib/configuration.js';

test('Windows captions require explicit mixed-output consent and release capture on stop/error', t => {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.exitCode = child.signalCode = null;
  child.kill = () => { child.exitCode = 0; child.emit('exit', 0); };
  const states = [], captions = [], levels = [], actions = [], inputs = [];
  let launched = 0;
  const controller = createWindowsDoubaoCaptions({ binary: 'captions.exe',
    launch: (binary, flags, options) => {
      launched++;
      assert.equal(binary, 'captions.exe');
      assert.deepEqual(flags, ['--system-output', '--actions', '--listen']);
      assert.equal(options.windowsHide, true);
      return child;
    },
    onState: state => states.push(state),
    onCaption: (text, final) => { captions.push([text, final]); return false; },
    onLevel: level => levels.push(level), onAction: action => actions.push(action), onInput: text => inputs.push(text),
    getCandidates: () => ({ actions: [{ id: 'wave' }], expressions: [] }),
  });
  t.after(() => { child.stdin.end(); child.stdout.end(); });
  assert.throws(() => controller.start({}), { code: 'AUDIO_CAPTURE_CONSENT' });
  const command = { operation: 'run', target: 'doubao-caption-start', value: { systemOutput: true, listen: false } };
  if (process.platform === 'win32') assert.equal(parseConfigCommand(command).value.systemOutput, true);
  else assert.throws(() => parseConfigCommand(command));
  assert.equal(launched, 0);
  controller.start({ systemOutput: true, autoActions: true, listen: true });
  const emit = value => child.stdout.write(JSON.stringify(value) + '\n');
  emit({ type: 'ready', actions: false, message: '默认扬声器' });
  emit({ type: 'level', value: .4 });
  emit({ type: 'caption', text: '我向你挥挥手', final: false });
  assert.equal(actions.length, 0);
  emit({ type: 'caption', text: '我向你挥挥手', final: true });
  emit({ type: 'caption', text: '第二句话', final: true });
  assert.equal(controller.state().text, '我向你挥挥手\n第二句话');
  emit({ type: 'user-input', text: '请点头' });
  assert.equal(actions[0].action, 'wave');
  assert.deepEqual(inputs, ['请点头']);
  assert.equal(states.at(-1).captureScope, 'default-output-mix');
  assert.match(states.at(-1).message, /包含其他应用/);
  emit({ type: 'error', message: '输出设备断开' });
  assert.equal(controller.running(), false);
  assert.equal(controller.state().message, '输出设备断开');
  assert.equal(controller.state().text, '');
  assert.deepEqual(captions.at(-1), ['', true]);
  assert.deepEqual(levels, [.4, null]);
});

test('Windows spoken action matching respects negation and the selected model catalog', () => {
  const candidates = { actions: [{ id: 'wave' }, { id: 'dance' }], expressions: [{ id: 'smile' }] };
  assert.equal(windowsCaptionAction('不要说我来跳舞', candidates), undefined);
  assert.equal(windowsCaptionAction('我向你鞠躬', candidates), undefined);
  assert.equal(windowsCaptionAction('他说我不会挥手', candidates), undefined);
  assert.equal(windowsCaptionAction('今天我们谈一谈跳舞的历史', candidates), undefined);
  assert.equal(windowsCaptionAction('我来给你跳一段舞', candidates)?.action, 'dance');
  assert.equal(windowsCaptionAction('我微笑着看着你', candidates)?.expression, 'smile');
  const actual = { actions: [{ id: 'dance-side' }, { id: 'dance-spin' }, { id: 'dance-bounce' }], expressions: [] };
  assert.equal(windowsCaptionAction('我来给你跳一段舞', actual)?.action, 'dance-side');
  assert.equal(windowsCaptionAction('我来转身亮相', actual)?.action, 'dance-spin');
  const newDance = { actions: [{ id: 'dance-arm-wave' }] };
  assert.equal(windowsCaptionAction('我来表演手臂波浪', newDance)?.action, 'dance-arm-wave');
  assert.equal(windowsCaptionAction('我不想表演手臂波浪', newDance), undefined);
  assert.equal(windowsCaptionAction('我来表演手臂波浪', actual), undefined);
  assert.equal(windowsCaptionAction('不要让我来给你跳一段舞', actual), undefined);
  assert.equal(windowsCaptionAction('他说：“我来跳舞”', actual), undefined);
  assert.equal(windowsCaptionAction('我来跳舞', { actions: [], expressions: [] }), undefined);
});

test('SenseVoice selection persists and launches an isolated local worker after explicit capture consent', async t => {
  const selection = { recognitionEngine: 'sensevoice', recognitionPython: 'C:\\语音 环境\\python.exe', recognitionModelDirectory: 'C:\\模型\\SenseVoice' };
  assert.equal(windowsCaptionRecognition().recognitionEngine, 'system');
  assert.throws(() => windowsCaptionRecognition({ recognitionEngine: 'unknown' }), { code: 'INVALID_REQUEST' });
  assert.throws(() => windowsCaptionRecognition({ recognitionPython: 'bad\0path' }), { code: 'INVALID_REQUEST' });
  if (process.platform === 'win32') {
    assert.equal(parseConfigCommand({ operation: 'set', target: 'voice', value: { recognition: { engine: 'sensevoice', python: selection.recognitionPython, modelDirectory: selection.recognitionModelDirectory } } }).value.recognition.engine, 'sensevoice');
  } else {
    assert.throws(() => parseConfigCommand({ operation: 'set', target: 'voice', value: { recognition: { engine: 'sensevoice' } } }));
  }
  const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough();
  child.exitCode = child.signalCode = null;
  let killed = false, launched = false;
  child.kill = () => { killed = true; child.exitCode = 0; child.emit('exit', 0); };
  const captions = [];
  const controller = createWindowsDoubaoCaptions({ binary: 'capture.exe', senseVoiceScript: 'worker.py',
    launch: (program, args, options) => {
      launched = true; assert.equal(program, selection.recognitionPython);
      assert.deepEqual(args, ['-I', '-u', '-X', 'utf8', 'worker.py', selection.recognitionModelDirectory, '--capture', 'capture.exe', '--system-output']);
      assert.equal(options.windowsHide, true); return child;
    }, onState: () => {}, onCaption: (text, final) => { captions.push([text, final]); return false; },
    onLevel: () => {}, getCandidates: () => ({ actions: [], expressions: [] }), onAction: () => {}, onInput: () => {},
  });
  t.after(() => { controller.stop(); child.stdout.end(); child.stdin.end(); });
  assert.throws(() => controller.start(selection), { code: 'AUDIO_CAPTURE_CONSENT' });
  assert.throws(() => controller.start({ recognitionEngine: 'sensevoice', systemOutput: true }), { code: 'ASR_SETUP' });
  assert.equal(launched, false);
  controller.start({ ...selection, systemOutput: true });
  child.stdout.write(JSON.stringify({ type: 'caption', text: '你好，这是中文识别。', final: true }) + '\n');
  assert.deepEqual(captions.at(-1), ['你好，这是中文识别。', true]);
  child.stdout.write(JSON.stringify({ type: 'error', message: 'model missing' }) + '\n');
  assert.equal(controller.running(), false); assert.equal(killed, true);
});

test('SenseVoice supports separate microphone action input and releases both workers on stop', async t => {
  const children = [], inputs = [], launches = [];
  const controller = createWindowsDoubaoCaptions({ binary: 'capture.exe', senseVoiceScript: 'worker.py',
    launch: (program, args) => {
      launches.push([program, args]);
      const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null, signalCode: null });
      child.kill = () => { child.exitCode = 0; child.emit('exit', 0); };
      children.push(child); return child;
    }, onState: () => {}, onCaption: () => false, onLevel: () => {}, onAction: () => {},
    onInput: text => inputs.push(text), getCandidates: () => ({ actions: [], expressions: [] }),
  });
  t.after(() => { controller.stop(); for (const child of children) { child.stdin.end(); child.stdout.end(); } });
  controller.start({ recognitionEngine: 'sensevoice', recognitionPython: 'python.exe', recognitionModelDirectory: 'models', systemOutput: true, listen: true });
  assert.equal(children.length, 2);
  assert.ok(launches[0][1].includes('--system-output'));
  assert.ok(launches[1][1].includes('--microphone'));
  children[1].stdout.write(JSON.stringify({ type: 'user-input', text: '挥手' }) + '\n');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(inputs, ['挥手']);
  assert.equal(children[1].exitCode, 0);
  controller.stop();
  assert.equal(children[0].exitCode, 0);
});

test('process audio capture uses the Doubao flag with no system-wide fallback', t => {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null, signalCode: null });
  child.kill = () => { child.exitCode = 0; child.emit('exit', 0); };
  const controller = createWindowsDoubaoCaptions({ binary: 'capture.exe', audioCapabilities: { processLoopback: true, defaultSource: 'doubao' },
    launch: (_binary, args) => { assert.ok(args.includes('--doubao')); assert.ok(!args.includes('--system-output')); return child; },
    onState: () => {}, onCaption: () => false, onLevel: () => {}, getCandidates: () => ({ actions: [], expressions: [] }), onAction: () => {}, onInput: () => {},
  });
  t.after(() => { controller.stop(); child.stdin.end(); child.stdout.end(); });
  controller.start({ systemOutput: true, audioSource: 'doubao' });
  assert.equal(controller.state().captureScope, 'doubao-process-tree');
  child.stdout.write(JSON.stringify({ type: 'caption', text: '只来自豆包', final: true }) + '\n');
  assert.doesNotMatch(controller.state().message, /默认扬声器/);
});

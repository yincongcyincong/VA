import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { createWindowsSystemCaptions } from '../desktop/windows-system-captions.js';
import { createWindowsAgentVoice, launchWindowsAgentVoice } from '../desktop/windows-agent-voice.js';
import { captionRecognition, windowsRecognition } from '../desktop/windows-recognition.js';

function childProcess(t) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null, signalCode: null,
  });
  child.kill = t.mock.fn(() => { child.signalCode = 'SIGTERM'; child.emit('exit'); });
  t.after(() => { child.stdin.destroy(); child.stdout.destroy(); });
  return child;
}

test('Windows system captions validate before capture, use only speaker audio, and release on stop', t => {
  const calls = [], captions = [];
  const child = childProcess(t);
  const controller = createWindowsSystemCaptions({
    binary: 'capture.exe', senseVoiceScript: 'worker.py',
    launch: (...args) => { calls.push(args); return child; },
    onState() {}, onCaption: (...args) => captions.push(args), onLevel() {},
  });
  assert.equal(controller.running(), false);
  assert.throws(() => controller.start({ language: 'en-US', translateTo: 'zh-CN' }), { code: 'CAPTION_TRANSLATION_UNSUPPORTED' });
  assert.throws(() => controller.start({ language: 'fr-FR', recognition: { engine: 'sensevoice' } }), { code: 'ASR_LANGUAGE' });
  assert.equal(calls.length, 0);
  controller.start({ language: 'en-US', recognition: { engine: 'system' } });
  assert.equal(calls[0][0], 'capture.exe');
  assert.deepEqual(calls[0][1], ['--system-output', '--language', 'en-US']);
  assert.equal(calls[0][2].windowsHide, true);
  child.stdout.write('{"type":"ready","message":"ready"}\n');
  child.stdout.write('{"type":"caption","text":"Hello","final":true}\n');
  assert.equal(controller.state().phase, 'active');
  assert.equal(controller.state().text, 'Hello');
  assert.deepEqual(captions[0], ['Hello', true]);
  controller.stop();
  assert.equal(controller.running(), false);
  assert.equal(child.kill.mock.callCount(), 1);
  assert.equal(controller.state().text, '');
  child.stdout.write('{"type":"caption","text":"stale","final":true}\n');
  assert.deepEqual(captions.at(-1), ['', true]);
});

test('Windows system captions route the selected language into the SenseVoice worker', t => {
  let command;
  const controller = createWindowsSystemCaptions({ binary: 'capture.exe', senseVoiceScript: 'worker.py',
    launch: (...args) => { command = args; return childProcess(t); }, onState() {}, onCaption() {}, onLevel() {},
  });
  controller.start({ language: 'ja-JP', recognition: { engine: 'sensevoice', python: 'python.exe', modelDirectory: 'models' } });
  assert.equal(command[0], 'python.exe');
  assert.deepEqual(command[1].slice(-5), ['--capture', 'capture.exe', '--system-output', '--language', 'ja-JP']);
  controller.stop();
});

test('Windows microphone language survives PCM capture and PowerShell fallback without shell interpolation', t => {
  const calls = [];
  const controller = createWindowsAgentVoice({ captureBinary: 'capture.exe',
    capture: { start: async () => true, stop() {} }, send() {}, onState() {},
    launch: (...args) => { calls.push(args); return childProcess(t); },
  });
  controller.start({}, { engine: 'system', language: 'en-US' });
  assert.deepEqual(calls[0][1], ['--agent-pcm', '--language', 'en-US']);
  controller.stop();
  launchWindowsAgentVoice({ language: 'en-US', launch: (...args) => { calls.push(args); return childProcess(t); } });
  const script = Buffer.from(calls.at(-1)[1].at(-1), 'base64').toString('utf16le');
  assert.match(script, /\} 'en-US'$/);
  assert.throws(() => launchWindowsAgentVoice({ language: "en-US';exit", launch: () => assert.fail('invalid locale') }), { code: 'VOICE_CONFIG' });
  assert.throws(() => windowsRecognition({ engine: 'sensevoice', language: 'fr-FR' }), { code: 'ASR_LANGUAGE' });
  assert.equal(captionRecognition(windowsRecognition({ language: 'en-US' })).recognitionLanguage, 'en-US');
});

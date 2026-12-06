import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { app, BrowserWindow, protocol, systemPreferences } from 'electron';

const [, , root, profile] = process.argv;
if (root.endsWith('.asar')) {
  Object.defineProperty(app, 'isPackaged', { value: true });
  Object.defineProperty(process, 'resourcesPath', { value: dirname(root) });
}
const data = join(profile, 'VA Desktop');
// Keep the real named-pipe endpoint file in the fixture's disposable profile.
process.env.APPDATA = profile;
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('mute-audio');
// Windows can become ready while the isolated profile is being written.
// Register the production scheme before that point, then verify main's registration.
const schemes = [{ scheme: 'va-app', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true,
} }];
protocol.registerSchemesAsPrivileged(schemes);
protocol.registerSchemesAsPrivileged = value => assert.deepEqual(value, schemes);
app.setPath('appData', profile);
app.setPath('userData', data);
app.setPath('documents', profile);
app.setPath('downloads', profile);

async function until(check, description) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await delay(30);
  }
  throw new Error('Timed out waiting for ' + description);
}

async function verify() {
  await mkdir(data, { recursive: true });
  const cameraAgent = join(profile, 'camera-agent.cjs');
  const received = join(profile, 'received.json');
  await writeFile(cameraAgent, `
    const fs = require('node:fs');
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    fs.writeFileSync(${JSON.stringify(received)}, JSON.stringify(input));
    console.log(JSON.stringify({ reply: '收到：' + input.message }));
  `);
  await writeFile(join(data, 'agent.json'), JSON.stringify({ mode: 'off', localAgent: {
    provider: 'claude', custom: { command: process.env.VA_TEST_NODE || 'node', args: [cameraAgent] },
  } }));
  const control = pathToFileURL(join(root, 'lib/control.js')).href;
  const speech = pathToFileURL(join(root, 'desktop/speech.js')).href;
  const music = pathToFileURL(join(root, 'desktop/windows-music.js')).href;
  const captions = pathToFileURL(join(root, 'desktop/windows-system-captions.js')).href;
  const controlStub = 'data:text/javascript,' + encodeURIComponent(`
    import { startControl as start } from ${JSON.stringify(control + '?original')};
    export { ControlError, request } from ${JSON.stringify(control + '?original')};
    export let handle;
    export async function startControl(callback) {
      const server = await start(callback);
      handle = callback;
      return server;
    }
  `);
  // Exercise renderer playback without invoking SAPI, a microphone or a model service.
  const speechStub = 'data:text/javascript,' + encodeURIComponent(`
    export * from ${JSON.stringify(speech + '?original')};
    export async function systemSpeech() {
      const samples = 16000 * 10;
      const wave = Buffer.alloc(44 + samples * 2);
      wave.write('RIFF'); wave.writeUInt32LE(wave.length - 8, 4); wave.write('WAVEfmt ', 8);
      wave.writeUInt32LE(16, 16); wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22);
      wave.writeUInt32LE(16000, 24); wave.writeUInt32LE(32000, 28);
      wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34);
      wave.write('data', 36); wave.writeUInt32LE(samples * 2, 40);
      return wave;
    }
  `);
  const musicStub = 'data:text/javascript,' + encodeURIComponent(`
    import * as original from ${JSON.stringify(music + '?original')};
    export * from ${JSON.stringify(music + '?original')};
    import { EventEmitter } from 'node:events';
    import { PassThrough } from 'node:stream';
    export let child;
    export async function windowsMusicStatus(config, resources) {
      return config.modelDirectory.endsWith('fixture-ready') ? { ready: true } : original.windowsMusicStatus(config, resources);
    }
    export function launchWindowsMusic() {
      child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stdin: new PassThrough() });
      const current = child;
      current.kill = () => { current.killed = true; current.stdout.end(); current.emit('close', 0); };
      return child;
    }
  `);
  const captionsStub = 'data:text/javascript,' + encodeURIComponent(`
    import { createWindowsSystemCaptions as create } from ${JSON.stringify(captions + '?original')};
    import { EventEmitter } from 'node:events';
    import { PassThrough } from 'node:stream';
    export let child;
    export function createWindowsSystemCaptions(options) {
      return create({ ...options, launch(binary, args, settings) {
        if (!args.includes('--system-output') || args.includes('--listen') || !settings.windowsHide) throw Error('Unexpected capture scope');
        child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stdin: new PassThrough(), exitCode: null, signalCode: null });
        const current = child;
        current.kill = () => { current.signalCode = 'SIGTERM'; current.stdout.end(); current.emit('exit'); };
        return child;
      } });
    }
  `);
  const hook = registerHooks({ resolve(specifier, context, next) {
    const result = next(specifier, context);
    const stub = result.url === control ? controlStub : result.url === speech ? speechStub : result.url === music ? musicStub
      : result.url === captions ? captionsStub : null;
    return stub ? { url: stub, shortCircuit: true } : result;
  } });
  const channel = await import(controlStub);
  const mediaStatus = systemPreferences.getMediaAccessStatus.bind(systemPreferences);
  let cameraGranted = true;
  systemPreferences.getMediaAccessStatus = kind => kind === 'camera'
    ? cameraGranted ? 'granted' : 'denied' : mediaStatus(kind);
  await import(pathToFileURL(join(root, 'desktop/main.js')).href);
  const command = await until(() => channel.handle, 'control readiness');
  await until(async () => {
    const state = await command({ type: 'status' });
    assert.notEqual(state.state, 'error', state.detail);
    return state.state === 'ready';
  }, 'the Windows renderer');
  await command({ type: 'settings' });
  const firstSettings = await until(() => BrowserWindow.getAllWindows().find(window =>
    window.webContents.getURL() === 'va-app://desktop/settings.html'), 'first settings window');
  await until(() => firstSettings.isVisible(), 'settings visible on the first open');
  const originalGalleryModel = (await command({ type: 'status' })).model.path;
  await firstSettings.webContents.executeJavaScript("document.getElementById('tab-models').click()");
  await until(() => firstSettings.webContents.executeJavaScript(
    "!!document.querySelector('#gallery-list [data-use=\"03_GPT_V2\"]')"), 'direct model selection buttons');
  assert.equal(await firstSettings.webContents.executeJavaScript(
    "!!document.getElementById('gallery-link') || !!document.querySelector('[data-gallery-provider]')"), false);
  assert.equal(await firstSettings.webContents.executeJavaScript(
    "document.querySelectorAll('#gallery-stage canvas').length"), 0);
  await firstSettings.webContents.executeJavaScript(
    "document.querySelector('#gallery-list [data-use=\"03_GPT_V2\"]').click()");
  await until(async () => (await command({ type: 'status' })).model.path.includes('03_GPT_V2'), 'direct model switch');
  await until(() => firstSettings.webContents.executeJavaScript(
    "!document.querySelector('#gallery-list [data-use=\"03_GPT_V2\"]').disabled"), 'direct model switch completed');
  assert.equal(await firstSettings.webContents.executeJavaScript(
    "document.querySelectorAll('#gallery-stage canvas').length"), 0, 'direct selection does not load a preview');
  assert.match(await firstSettings.webContents.executeJavaScript(
    "window.va.modelLibrary('use-pack', 'not-a-library-model').then(() => '', error => error.message)"), /模型/);
  assert.ok((await command({ type: 'status' })).model.path.includes('03_GPT_V2'));
  await command({ type: 'model', path: originalGalleryModel });
  firstSettings.close();
  await until(() => firstSettings.isDestroyed(), 'settings closed');

  cameraGranted = false;
  await assert.rejects(command({ type: 'camera' }), { code: 'CAMERA_PERMISSION' });
  cameraGranted = true;
  const photo = await command({ type: 'camera' });
  assert.equal(photo.mime, 'image/jpeg');
  assert.equal(Buffer.from(photo.data, 'base64').readUInt16BE(), 0xffd8);
  assert.ok(photo.width > 1 && photo.height > 1 && Math.max(photo.width, photo.height) <= 1280);
  assert.equal(BrowserWindow.getAllWindows().some(window =>
    window.webContents.getURL() === 'va-app://desktop/camera.html'), false);

  const configBefore = await readFile(join(data, 'agent.json'), 'utf8');
  const answer = await command({ type: 'camera', agent: 'custom', question: '照片是什么？', includeImage: true });
  assert.equal(answer.reply, '收到：照片是什么？');
  assert.ok(answer.data);
  const input = JSON.parse(await readFile(received, 'utf8'));
  assert.equal(input.sessionId, null);
  assert.equal(input.image.mime, 'image/jpeg');
  assert.equal(Buffer.from(input.image.data, 'base64').readUInt16BE(), 0xffd8);
  assert.equal(await readFile(join(data, 'agent.json'), 'utf8'), configBefore);
  const textOnly = await command({ type: 'camera', agent: 'custom', question: '再看看？' });
  assert.equal(textOnly.reply, '收到：再看看？');
  assert.equal(textOnly.data, undefined);
  await assert.rejects(command({ type: 'camera', agent: 'custom', model: 'invalid', question: '测试' }), { code: 'INVALID_ARGUMENTS' });

  const selfie = await command({ type: 'selfie' });
  assert.ok(selfie.png);
  assert.equal(Buffer.from(selfie.png, 'base64').subarray(1, 4).toString(), 'PNG');

  const spoken = await command({ type: 'perform', speech: '测试朗读和跳舞可以同时进行。', wait: false });
  await until(async () => (await command({ type: 'status' })).speechPerformance?.id === spoken.id, 'speech playback');
  const dance = await command({ type: 'perform', action: 'dance-side', speech: '旧版附带台词' });
  assert.equal(dance.speech, '');
  const acting = await command({ type: 'status' });
  assert.equal(acting.performance.id, dance.id);
  assert.equal(acting.speechPerformance.id, spoken.id);
  const controls = await until(() => BrowserWindow.getAllWindows().find(window =>
    window.webContents.getURL() === 'va-app://desktop/controls.html'), 'controls');
  // Fractional Windows display scaling may round a DIP by one pixel.
  assert.ok(Math.abs(controls.getBounds().height - 60) <= 1);
  await controls.webContents.executeJavaScript("document.getElementById('stop-speaking').click()");
  await until(async () => {
    const state = await command({ type: 'status' });
    assert.equal(state.performance?.id, dance.id);
    return !state.speechPerformance;
  }, 'stopping speech without interrupting motion');
  await command({ type: 'stop' });
  assert.equal((await command({ type: 'status' })).performance, null);

  // Every Windows dance runs through the real renderer and planted-foot path.
  // Optional captures also exercise the user's model inside this isolated profile.
  const { actions, danceActions } = await import(pathToFileURL(join(root, 'desktop/actions.js')).href);
  const originalModel = (await command({ type: 'status' })).model.path;
  if (process.env.VA_TEST_DANCE_MODEL) await command({ type: 'model', path: process.env.VA_TEST_DANCE_MODEL });
  const avatarWindow = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'va-app://desktop/index.html');
  assert.equal(await avatarWindow.webContents.executeJavaScript('(async () => (await window.va.initialModel()).platform)()'), 'win32');
  const savePose = async name => {
    if (!process.env.VA_TEST_DANCE_CAPTURE) return;
    await mkdir(process.env.VA_TEST_DANCE_CAPTURE, { recursive: true });
    const { png } = await command({ type: 'photo' });
    await writeFile(join(process.env.VA_TEST_DANCE_CAPTURE, name + '.png'), Buffer.from(png, 'base64'));
  };
  await savePose('idle');
  for (const action of ['dance', ...danceActions]) {
    const state = await command({ type: 'status' });
    assert.ok(state.model.motions.includes(action), action);
    const job = await command({ type: 'perform', action, wait: false });
    await until(async () => (await command({ type: 'status' })).performance?.id === job.id, action + ' started');
    await delay(650);
    await savePose(action + '-a');
    await delay(650);
    await savePose(action + '-b');
    assert.equal((await command({ type: 'status' })).state, 'ready');
    await command({ type: 'stop' });
  }
  if (process.env.VA_TEST_DANCE_MODEL) await command({ type: 'model', path: originalModel });

  // Parameter patches travel through the same CLI/MCP handler, persistence,
  // reload and renderer path as user edits, without changing a real profile.
  const performancePath = join(data, 'performance.json');
  const savedPerformance = await readFile(performancePath, 'utf8');
  const configureMotion = value => command({ type: 'configuration', operation: 'set', target: 'actions', value });
  await configureMotion({ actions: { 'dance-side': { parameters: { feet: { stride: .55, lift: .035 } } } } });
  await configureMotion({ actions: { 'dance-side': { parameters: { feet: { maxKneeBend: 85 } } } } });
  const effective = await command({ type: 'configuration', operation: 'get', target: 'actions' });
  assert.equal(effective.actions['dance-side'].parameters.feet.stride, .55);
  assert.equal(effective.actions['dance-side'].parameters.feet.lift, .035);
  assert.equal(effective.actions['dance-side'].parameters.feet.maxKneeBend, 85);
  assert.ok(effective.actions.idle.parameters.rotations);
  const validPerformance = await readFile(performancePath, 'utf8');
  await assert.rejects(configureMotion({ actions: { 'dance-side': { parameters: { feet: { maxKneeBend: 200 } } } } }),
    { code: 'PERFORMANCE_CONFIG' });
  assert.equal(await readFile(performancePath, 'utf8'), validPerformance);
  const tunedJob = await command({ type: 'perform', action: 'dance-side', wait: false });
  await until(async () => (await command({ type: 'status' })).performance?.id === tunedJob.id, 'configured dance started');
  await delay(100);
  assert.equal((await command({ type: 'status' })).state, 'ready');
  await command({ type: 'stop' });
  await writeFile(performancePath, savedPerformance);
  await command({ type: 'actions', reload: true });

  // Exercise the Windows model settings and real dance/pause lifecycle with
  // classification events; audio stays synthetic and no hardware is opened.
  await command({ type: 'configuration', operation: 'set', target: 'agent', value: { mode: 'astrbot' } });
  await assert.rejects(command({ type: 'configuration', operation: 'set', target: 'desktop', value: { musicDance: true } }), { code: 'MUSIC_SETUP' });
  await command({ type: 'configuration', operation: 'set', target: 'voice', value: {
    musicDetection: { python: process.env.VA_TEST_NODE, modelDirectory: join(profile, 'fixture-ready') },
  } });
  await command({ type: 'show' });
  await command({ type: 'configuration', operation: 'set', target: 'desktop', value: { musicDance: true } });
  const musicModule = await import(musicStub);
  assert.ok(musicModule.child);
  for (const event of [{ type: 'ready' }, { type: 'score', music: 0.9 }, { type: 'score', music: 0.9 }]) {
    musicModule.child.stdout.write(JSON.stringify(event) + '\n');
  }
  await until(async () => (await command({ type: 'status' })).performance?.source === 'music', 'automatic music dance');
  const playing = musicModule.child;
  await command({ type: 'hide' });
  assert.equal(playing.killed, true);
  assert.equal((await command({ type: 'senses' })).music.state, 'paused');
  await command({ type: 'configuration', operation: 'set', target: 'desktop', value: { musicDance: false } });
  await command({ type: 'stop' });

  await command({ type: 'chat' });
  const settings = await until(() => BrowserWindow.getAllWindows().find(window =>
    window.webContents.getURL() === 'va-app://desktop/settings.html'), 'Windows settings');
  assert.equal(settings.isMenuBarVisible(), false);
  const evaluate = code => settings.webContents.executeJavaScript(code);
  const configRun = (target, value) => command({ type: 'configuration', operation: 'run', target, value });
  const diagnostics = await configRun('doctor');
  assert.equal(diagnostics.platform, 'win32');
  assert.ok(diagnostics.checks.some(item => item.id === 'desktop' && item.status === 'ok'));
  const captionStatus = await configRun('system-captions-status');
  assert.equal(captionStatus.supported, true);
  assert.equal(captionStatus.translationSupported, false);
  await until(() => evaluate("!document.getElementById('system-captions-panel').hidden"), 'Windows system captions panel');
  assert.equal(await evaluate("document.getElementById('system-captions-target').closest('label').hidden"), true);
  await assert.rejects(configRun('system-captions-start', { language: 'en-US', translateTo: 'zh-CN' }), { code: 'CAPTION_TRANSLATION_UNSUPPORTED' });
  const system = await import(captionsStub);
  assert.equal(system.child, undefined);
  await configRun('system-captions-start', { language: 'en-US', translateTo: '' });
  system.child.stdout.write('{"type":"ready","message":"ready"}\n');
  system.child.stdout.write('{"type":"caption","text":"Windows test captions","final":true}\n');
  assert.equal((await configRun('system-captions-status')).text, 'Windows test captions');
  await until(() => evaluate("document.getElementById('system-captions-text').textContent === 'Windows test captions'"), 'Windows caption text');
  await command({ type: 'configuration', operation: 'set', target: 'voice', value: { recognition: { language: 'en-US' } } });
  assert.equal(system.child.signalCode, 'SIGTERM');
  assert.equal((await configRun('system-captions-status')).phase, 'idle');
  await until(() => evaluate("document.querySelector('#speech-recognition-form [name=language]')?.value === 'en-US'"), 'Windows recognition language setting');
  await until(() => evaluate("!!document.getElementById('windows-music-form')"), 'music model settings');
  assert.equal(await evaluate("document.getElementById('character')"), null);
  await command({ type: 'configuration', operation: 'set', target: 'agent', value: {
    mode: 'local', localAgent: { provider: 'deepseekharness' },
  } });
  await until(() => evaluate("!document.getElementById('deepseek-role').hidden"), 'DeepSeek role controls on Windows');
  await command({ type: 'configuration', operation: 'set', target: 'agent', value: { mode: 'doubao-client' } });
  await command({ type: 'configuration', operation: 'set', target: 'voice', value: { recognition: { engine: 'sensevoice' } } });
  await until(() => evaluate("!!document.getElementById('doubao-audio-source')"), 'audio source selector');
  assert.equal(await evaluate("document.getElementById('doubao-system-output').checked"), false);
  await until(() => evaluate("!document.getElementById('doubao-listen-actions').disabled"), 'SenseVoice microphone action controls');
  const source = await evaluate("document.getElementById('doubao-audio-source').value");
  await command({ type: 'configuration', operation: 'set', target: 'desktop', value: { language: 'en' } });
  await until(() => evaluate("document.getElementById('tab-agent').textContent === 'Agent Integration'"), 'English Windows settings');
  assert.equal(await evaluate("document.getElementById('windows-music-form').querySelector('h2').textContent"), 'Music detection model');
  assert.equal(await evaluate("document.getElementById('doubao-audio-source').value"), source);
  assert.equal(await evaluate("document.getElementById('doubao-system-output').checked"), false);
  const getDesktop = () => command({ type: 'configuration', operation: 'get', target: 'desktop' });
  const originalDesktop = await getDesktop();
  await assert.rejects(evaluate("window.va.settings({ theme: 'sakura', scale: 400 })"), /缩放范围/u);
  assert.deepEqual(await getDesktop(), originalDesktop);
  await evaluate("window.va.settings({ theme: 'sakura' })");
  const node = process.env.VA_TEST_NODE;
  const cli = fileURLToPath(new URL('../../bin/va.js', import.meta.url));
  const runCli = async (...args) => JSON.parse((await promisify(execFile)(node, [cli, '--json', ...args],
    { cwd: profile, windowsHide: true })).stdout);

  const client = new Client({ name: 'va-windows-desktop-smoke', version: '1.0.0' });
  try {
    await client.connect(new StdioClientTransport({ command: node, args: [cli, 'mcp'] }));
    const mcp = async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: { section: 'desktop', ...args } });
      assert.equal(Boolean(result.isError), false, JSON.stringify(result.content));
      return JSON.parse(result.content[0].text);
    };

    const initial = await runCli('config', 'get', 'desktop');
    assert.equal(initial.ok, true);
    assert.equal(initial.theme, 'sakura', 'CLI reads the setting written by the window');

    const [cliSet, mcpSet] = await Promise.all([
      runCli('config', 'set', 'desktop', '{"scale":81}'),
      mcp('va_config_set', { patch: { view: 'portrait' } }),
    ]);
    assert.equal(cliSet.ok, true);
    assert.equal(cliSet.scale, 81);
    assert.equal(mcpSet.view, 'portrait');

    const [cliRead, mcpRead] = await Promise.all([runCli('config', 'get', 'desktop'), mcp('va_config_get')]);
    const expected = { theme: 'sakura', scale: 81, view: 'portrait' };
    for (const [field, value] of Object.entries(expected)) {
      assert.equal(cliRead[field], value, 'CLI reads ' + field);
      assert.equal(mcpRead[field], value, 'MCP reads ' + field);
    }
    const saved = JSON.parse(await readFile(join(data, 'settings.json'), 'utf8'));
    for (const [field, value] of Object.entries(expected)) assert.equal(saved[field], value, 'disk persists ' + field);
    await until(() => evaluate(`document.querySelector('#scale').value === '81'
      && document.documentElement.dataset.theme === 'sakura'
      && document.querySelector('#view [data-choice=portrait]').getAttribute('aria-pressed') === 'true'`),
    'Windows settings window receives CLI and MCP updates');
  } finally {
    await client.close();
  }
  hook.deregister();
  await writeFile(join(profile, 'result.json'), JSON.stringify({ camera: true, photoQuestion: true,
    isolatedAgent: true, selfie: true, independentPlayback: true, stopSpeaking: true,
    musicDance: true, pauseWhenHidden: true, windowsSettings: true, deepseekRole: true, captionSources: true,
    systemCaptions: true, recognitionLanguage: true, desktopConfigClients: true }));
}

let failed = false;
function fail(error) {
  if (failed) return;
  failed = true;
  void writeFile(join(profile, 'result.json'), JSON.stringify({ error: error?.stack ?? String(error) }))
    .finally(() => app.exit(1));
}
process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);
void verify().then(() => app.exit(0), fail);

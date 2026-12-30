import { checkGroupSettings } from './group-settings.mjs';
import { checkAlertSettings } from './alert-settings.mjs';
import { checkPetClick } from './pet-click.mjs';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs, { appendFile, chmod, mkdir, readFile, rmdir, writeFile } from 'node:fs/promises';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { basename, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { zstdCompressSync } from 'node:zlib';
import { app, BrowserWindow, ipcMain, screen, systemPreferences } from 'electron';

const [, , root, profile] = process.argv;
const data = join(profile, 'VA Desktop');
const sessionsPath = join(data, 'local-agent-sessions.json');
const history = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const bound = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('mute-audio');

async function waitFor(check, description) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(25);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function prepare() {
  await mkdir(data);
  app.setPath('appData', profile);
  app.setPath('documents', profile);
  app.setPath('downloads', profile);
  await writeFile(join(data, 'settings.json'), JSON.stringify({
    screenInterval: 58,
    modelPath: join(profile, 'old-VA.app', 'Contents', 'Resources', 'app.asar', 'assets', 'models', 'Gemini 娘.glb'),
  }));
  await writeFile(join(data, 'agent.json'), JSON.stringify({
    mode: 'local', localAgent: { provider: 'claude', claude: { command: join(profile, 'missing-claude') } },
  }));

  const entry = pathToFileURL(join(root, 'desktop', 'main.js')).href;
  const control = pathToFileURL(join(root, 'lib', 'control.js')).href;
  const controlDir = process.env.VA_TEST_CONTROL_DIR;
  await chmod(controlDir, 0o700);
  const testPath = 'data:text/javascript,' + encodeURIComponent(`
    export * from 'node:path';
    import { join as realJoin } from 'node:path';
    export function join(first, ...rest) {
      return first === '/tmp' && rest[0] === 'va-desktop-' + process.getuid()
        ? ${JSON.stringify(controlDir)} : realJoin(first, ...rest);
    }
  `);
  const controlIsolation = 'data:text/javascript,' + encodeURIComponent(`
    import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, next) {
      return specifier === 'node:path' && context.parentURL?.split('?')[0].endsWith('/lib/control.js')
        ? { url: ${JSON.stringify(testPath)}, shortCircuit: true }
        : next(specifier, context);
    } });
  `);
  await import(controlIsolation);
  const controlStub = 'data:text/javascript,' + encodeURIComponent(`
    import { startControl as start } from ${JSON.stringify(control + '?original')};
    export { ControlError, request, profileId, profilePattern } from ${JSON.stringify(control + '?original')};
    export let handle;
    export async function startControl(callback) {
      const server = await start(callback);
      handle = callback;
      return server;
    }
  `);
  const hook = registerHooks({ resolve(specifier, context, next) {
    const result = next(specifier, context);
    return result.url === control ? { url: controlStub, shortCircuit: true } : result;
  } });
  const channel = await import(controlStub);

  const microphone = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
  let stops = 0;
  microphone.kill = () => { stops++; };
  systemPreferences.askForMediaAccess = async () => true;
  const mediaStatus = systemPreferences.getMediaAccessStatus.bind(systemPreferences);
  let cameraGranted = true;
  systemPreferences.getMediaAccessStatus = kind => kind === 'camera'
    ? (cameraGranted ? 'granted' : 'denied') : mediaStatus(kind);
  const spawn = childProcess.spawn;
  const execFile = childProcess.execFile;
  const doubaoRequests = [];
  const synthesisRequests = [];
  const synthesisVoices = [];
  const subtitlePages = [];
  ipcMain.on('va:bubble', (_event, _text, page) => subtitlePages.push(page));
  let doubaoSendFails = false;
  let doubaoCaptionHelper;
  let systemCaptionHelper;
  let systemCaptionFlags;
  let microphoneFlags;
  childProcess.spawn = (command, args, options) => {
    const systemAudio = args?.includes('--system-audio');
    if (basename(command) === 'va-doubao-captions' && (systemAudio || args?.includes('--actions'))) {
      const captions = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null, signalCode: null,
      });
      captions.kill = () => {
        captions.signalCode = 'SIGTERM';
        captions.stdout.end();
        queueMicrotask(() => captions.emit('exit'));
      };
      if (systemAudio) {
        systemCaptionHelper = captions;
        systemCaptionFlags = args;
      } else {
        doubaoCaptionHelper = captions;
      }
      return captions;
    }
    if (args?.[0] !== '--agent-pcm') return spawn(command, args, options);
    microphoneFlags = args;
    return microphone;
  };
  childProcess.execFile = (binary, ...args) => {
    if (basename(binary) === 'va-doubao-captions' && args[0]?.[0] === '--reference-file') {
      const stdout = JSON.stringify({ type: 'reference-text', text: '你好，这是参考录音。' });
      queueMicrotask(() => args.at(-1)(null, stdout, ''));
      return new EventEmitter();
    }
    if (binary === '/usr/bin/say' && args[0]?.includes('--file-format=WAVE')) {
      synthesisRequests.push(args[0].at(-1));
      synthesisVoices.push(args[0][0] === '-v' ? args[0][1] : '');
    }
    if (basename(binary) !== 'va-doubao-client') return execFile(binary, ...args);
    const stdin = new PassThrough();
    const chunks = [];
    stdin.on('data', chunk => chunks.push(chunk));
    stdin.once('end', () => {
      const request = JSON.parse(Buffer.concat(chunks).toString());
      doubaoRequests.push(request);
      const response = request.op === 'inspect'
        ? { ok: true, data: { route: 'fixture-doubao-chat', title: '豆包测试对话' } }
        : doubaoSendFails ? { ok: false, code: 'CLIENT_DRAFT', message: '豆包聊天框已有草稿。' } : { ok: true, data: {} };
      args.at(-1)(null, JSON.stringify(response));
    });
    return { stdin };
  };
  syncBuiltinESMExports();
  await import(entry);
  return async function verify() {
    const command = await waitFor(() => channel.handle, 'control readiness');
    const status = await waitFor(async () => {
      const status = await command({ type: 'status' });
      assert.notEqual(status.state, 'error', status.detail);
      return status.state === 'ready' && status;
    }, 'the rendered cover');
    assert.equal(status.model.path, join(root, 'assets', 'models', 'VA Cover.vrm'));
    assert.equal(status.model.checked, true);
    assert.equal(status.model.textureWarning, false);
    assert.ok(status.model.bones.includes('head'));
    assert.equal((await command({ type: 'configuration', operation: 'get', target: 'model' })).useDefault, true);

    const controls = await waitFor(() => BrowserWindow.getAllWindows().find(window =>
      window.webContents.getURL() === 'va-app://desktop/controls.html'), 'the avatar controls');
    assert.equal(await controls.webContents.executeJavaScript(
      "getComputedStyle(document.querySelector('#stop-speaking')).color"), 'rgb(255, 255, 255)');
    const debuggerClient = controls.webContents.debugger;
    debuggerClient.attach('1.3');
    try {
      await debuggerClient.sendCommand('DOM.enable');
      await debuggerClient.sendCommand('CSS.enable');
      const { root: { nodeId } } = await debuggerClient.sendCommand('DOM.getDocument');
      for (const [selector, label] of [['#stop-speaking', '停止朗读'], ['#settings', '打开设置']]) {
        const { nodeId: button } = await debuggerClient.sendCommand('DOM.querySelector', { nodeId, selector });
        const tooltip = () => controls.webContents.executeJavaScript(
          `getComputedStyle(document.querySelector(${JSON.stringify(selector)}), '::after').content`);
        assert.equal(await tooltip(), 'none');
        await debuggerClient.sendCommand('CSS.forcePseudoState', { nodeId: button, forcedPseudoClasses: ['hover'] });
        assert.equal(await tooltip(), JSON.stringify(label));
        await debuggerClient.sendCommand('CSS.forcePseudoState', { nodeId: button, forcedPseudoClasses: [] });
      }
    } finally {
      debuggerClient.detach();
    }
    const avatarWindow = BrowserWindow.getAllWindows().find(window =>
      window.webContents.getURL() === 'va-app://desktop/index.html');
    assert.ok(avatarWindow);
    const originalSend = avatarWindow.webContents.send;
    const originalTimeout = globalThis.setTimeout;
    let pendingIdleTimer;
    const idleRequests = new Map();
    const playedIdleMotions = [];
    const observeIdleResult = (_event, id, response) => {
      const motion = idleRequests.get(id);
      if (motion && response.ok && response.data) playedIdleMotions.push(motion);
    };
    try {
      globalThis.setTimeout = (callback, ms, ...args) => {
        const timer = originalTimeout(callback, ms, ...args);
        if (callback.name === 'playIdleMotion') pendingIdleTimer = { callback, timer };
        return timer;
      };
      avatarWindow.webContents.send = function (...args) {
        if (args[0] === 'va:request' && args[2]?.type === 'idle-motion') idleRequests.set(args[1], args[2].plan.motion);
        return originalSend.apply(this, args);
      };
      ipcMain.on('va:response', observeIdleResult);
      await command({ type: 'show' });
      await waitFor(async () => (await command({ type: 'status' })).visible, 'the visible avatar');
      const firstIdle = await waitFor(() => pendingIdleTimer, 'the visible avatar to schedule an idle motion');
      clearTimeout(firstIdle.timer);
      await firstIdle.callback();
      assert.equal(playedIdleMotions.length, 1);
      assert.match(playedIdleMotions[0], /^idle-(look|shift)$/);
      const happy = await command({ type: 'perform', action: 'happy' });
      assert.equal((await command({ type: 'status' })).performance?.id, happy.id);
      await command({ type: 'stop' });
      const secondIdle = await waitFor(() => pendingIdleTimer !== firstIdle && pendingIdleTimer, 'the next idle motion');
      clearTimeout(secondIdle.timer);
      await secondIdle.callback();
      assert.equal(playedIdleMotions.length, 2);
      assert.notEqual(playedIdleMotions[1], playedIdleMotions[0]);
    } finally {
      await command({ type: 'hide' });
      ipcMain.off('va:response', observeIdleResult);
      avatarWindow.webContents.send = originalSend;
      globalThis.setTimeout = originalTimeout;
    }
    await command({ type: 'configuration', operation: 'set', target: 'actions', value: {
      actions: { 'quick-wave': {
        label: '短挥手', motion: 'wave', seconds: 0.3,
        animation: { signals: { wave: 'strength * 0.75' } },
        timeline: { keyframes: [{ at: 0, bones: { head: [0, 0, 0] } }, { at: 1, bones: { head: [0, 0, 12] } }] },
        models: { [status.model.modelKey]: { wristRoll: .4 } },
      } },
    } });
    const selfiePlans = [];
    avatarWindow.webContents.send = function (...args) {
      if (args[0] === 'va:request' && args[2]?.selfie) selfiePlans.push(args[2].plan);
      return originalSend.apply(this, args);
    };
    try {
      const wave = await command({ type: 'selfie', action: 'quick-wave', expression: 'smile' });
      const kiss = await command({ type: 'selfie', action: 'kiss', expression: 'neutral' });
      for (const [result, action] of [[wave, 'quick-wave'], [kiss, 'kiss']]) {
        assert.equal(result.action, action);
        assert.equal(result.speech, '');
        assert.equal(result.completed, true);
        const png = Buffer.from(result.png, 'base64');
        assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
        assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [780, 1040]);
      }
      assert.deepEqual(selfiePlans.map(({ motion, seconds, face }) => [motion, seconds, face.label]), [
        ['wave', 0.3, '微笑'], ['kiss', 2.6, '平静'],
      ]);
      assert.equal(selfiePlans[0].animation.signals.wave, 'strength * 0.75');
      assert.equal(selfiePlans[0].animation.hand.mode, 'aim');
      assert.equal(selfiePlans[0].timeline.keyframes.length, 2);
      assert.equal(selfiePlans[0].wristRoll, .4);
      await assert.rejects(command({ type: 'selfie', action: 'missing' }), { code: 'INVALID_REQUEST' });
    } finally {
      avatarWindow.webContents.send = originalSend;
    }
    const evaluateAvatar = code => avatarWindow.webContents.executeJavaScript(code);
    await evaluateAvatar(`(() => {
      const start = AudioBufferSourceNode.prototype.start;
      window.audioStarts = 0;
      window.audioEnds = 0;
      AudioBufferSourceNode.prototype.start = function (...args) {
        start.apply(this, args);
        window.audioStarts++;
        this.addEventListener('ended', () => window.audioEnds++, { once: true });
      };
    })()`);
    const speech = '测试停止朗读。'.repeat(20);
    const started = await command({ type: 'perform', speech, wait: false });
    await waitFor(async () => (await command({ type: 'status' })).speech === speech, 'the speaking avatar');
    await waitFor(() => evaluateAvatar('window.audioStarts === 1'), 'audio playing through the renderer');
    const action = await command({ type: 'perform', action: 'dance-side', speech: '旧客户端附带的台词' });
    assert.equal(action.speech, '');
    assert.equal(action.completed, false);
    const acting = await command({ type: 'status' });
    assert.equal(acting.performance?.id, action.id);
    assert.equal(acting.performance.hasSpeech, false);
    assert.equal(acting.speechPerformance?.id, started.id);
    assert.equal(acting.speech, speech);
    assert.equal(await controls.webContents.executeJavaScript(`(() => {
      const button = document.querySelector('#stop-speaking');
      if (button?.nextElementSibling?.id !== 'settings') return false;
      button.click();
      return true;
    })()`), true);
    await waitFor(async () => {
      const current = await command({ type: 'status' });
      assert.equal(current.performance?.id, action.id);
      return !current.speechPerformance && !current.speech;
    }, 'the interrupted speech');
    await command({ type: 'stop' });
    assert.equal((await command({ type: 'perform', expression: 'neutral', wait: true })).completed, true);

    app.on('browser-window-created', (_event, win) => {
      win.once('ready-to-show', () => {
        if (win.webContents.getURL() !== 'va-app://desktop/settings.html') return;
        win.setFocusable(false);
        win.setIgnoreMouseEvents(true);
        win.setOpacity(0);
      });
    });
    await command({ type: 'chat' });
    const settings = await waitFor(() => BrowserWindow.getAllWindows().find(window =>
      window.webContents.getURL() === 'va-app://desktop/settings.html'), 'settings');
    const settingsScript = code => settings.webContents.executeJavaScript(code);
    const desktopConfig = operation => value => command({ type: 'configuration', operation, target: 'desktop', value });
    const getDesktop = desktopConfig('get');
    const setDesktop = desktopConfig('set');
    const avatar = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'va-app://desktop/index.html');
    const settingsPath = join(data, 'settings.json');
    const diskSettings = async () => JSON.parse(await readFile(settingsPath, 'utf8'));
    const original = await getDesktop();
    const originalBounds = avatar.getBounds();
    assert.equal(original.screenInterval, 60);
    assert.equal(original.teamEnabled, undefined);
    await waitFor(() => settingsScript("!document.querySelector('#scale').disabled"), 'desktop settings');
    await checkAlertSettings(settingsScript, waitFor, getDesktop);
    await checkGroupSettings(settingsScript, waitFor, getDesktop);
    assert.deepEqual(await settingsScript("['min', 'max'].map(key => Number(document.querySelector('#scale')[key]))"), [40, 110]);
    await assert.rejects(settingsScript("window.va.settings({ theme: 'sakura', screenInterval: 11 })"), /请选择/u);
    assert.deepEqual(await getDesktop(), original);

    await settingsScript(`{
      const slider = document.querySelector('#scale');
      slider.value = 79;
      slider.dispatchEvent(new Event('input'));
    }`);
    await waitFor(() => avatar.getBounds().width !== originalBounds.width, 'the scale preview');
    await settingsScript("window.va.settings({ theme: 'sakura' })");
    assert.equal((await getDesktop()).scale, original.scale);
    assert.equal((await diskSettings()).scale, original.scale);
    assert.deepEqual((await diskSettings()).windowPosition, original.windowPosition);
    assert.equal(await settingsScript("document.querySelector('#scale').value"), '79');
    await settingsScript("document.querySelector('#scale').dispatchEvent(new Event('change'))");
    await waitFor(async () => (await getDesktop()).scale === 79, 'the saved scale');

    const stable = await getDesktop();
    const stableBounds = avatar.getBounds();
    const stableDisk = await diskSettings();
    await mkdir(settingsPath + '.tmp');
    try {
      await assert.rejects(settingsScript("window.va.settings({ theme: 'starlight', view: 'portrait', scale: 83 })"), /EISDIR|EPERM/u);
      assert.deepEqual(await getDesktop(), stable);
      assert.deepEqual(avatar.getBounds(), stableBounds);
      assert.deepEqual(await diskSettings(), stableDisk);
      assert.equal(await settingsScript("document.documentElement.dataset.theme"), 'sakura');
    } finally {
      await rmdir(settingsPath + '.tmp');
    }

    const node = process.env.VA_TEST_NODE;
    const cli = fileURLToPath(new URL('../../bin/va.js', import.meta.url));
    const runCli = async (...args) => JSON.parse((await promisify(execFile)(node,
      ['--import', controlIsolation, cli, '--json', ...args], { cwd: profile })).stdout);
    const client = new Client({ name: 'va-desktop-smoke', version: '1.0.0' });
    try {
      await client.connect(new StdioClientTransport({ command: node, args: ['--import', controlIsolation, cli, 'mcp'] }));
      const mcp = async (name, args) => {
        const result = await client.callTool({ name, arguments: { section: 'desktop', ...args } });
        assert.equal(Boolean(result.isError), false, JSON.stringify(result.content));
        return JSON.parse(result.content[0].text);
      };
      const [cliSet, mcpSet] = await Promise.all([
        runCli('config', 'set', 'desktop', '{"theme":"starlight"}'),
        mcp('va_config_set', { patch: { view: 'portrait' } }),
      ]);
      assert.equal(cliSet.ok, true);
      assert.equal(mcpSet.view, 'portrait');
      const effective = await mcp('va_config_get');
      const throughCli = await runCli('config', 'get', 'desktop');
      assert.equal(throughCli.ok, true);
      assert.equal(throughCli.theme, 'starlight');
      assert.equal(effective.theme, 'starlight');
      assert.equal(effective.view, 'portrait');
      assert.equal(effective.scale, 79);
      assert.equal((await diskSettings()).view, 'portrait');
      await waitFor(() => settingsScript("document.documentElement.dataset.theme === 'starlight' && document.querySelector('#view [data-choice=portrait]').getAttribute('aria-pressed') === 'true'"),
        'settings notifications from CLI and MCP');
    } finally {
      await client.close();
    }
    await setDesktop({ scale: original.scale, view: original.view, theme: original.theme, windowPosition: original.windowPosition });

    await settingsScript("document.querySelector('#tab-performance').click()");
    await waitFor(() => settingsScript("!document.querySelector('#dialogue-save').disabled"), 'the action dialogue editor');
    assert.equal(await settingsScript(`(() => {
      const style = selector => getComputedStyle(document.querySelector(selector));
      const dialogue = style('#dialogue-scope');
      const language = style('#interface-language');
      return ['appearance', 'backgroundColor', 'borderRadius', 'fontFamily', 'paddingTop']
        .every(property => dialogue[property] === language[property]);
    })()`), true);
    await settingsScript(`{
      const lines = document.querySelector('#dialogue-lines');
      lines.value = '全局测试台词';
      document.querySelector('#dialogue-save').click();
    }`);
    await waitFor(() => settingsScript("document.querySelector('#dialogue-status').textContent === '已保存台词。'"),
      'the saved global action dialogue');
    await settingsScript(`{
      const scope = document.querySelector('#dialogue-scope');
      scope.value = 'model';
      scope.dispatchEvent(new Event('change'));
    }`);
    await waitFor(() => settingsScript("document.querySelector('#dialogue-lines').value === '全局测试台词'"),
      'the selected avatar inheriting global action dialogue');
    await settingsScript(`{
      document.querySelector('#dialogue-lines').value = '角色测试台词';
      document.querySelector('#dialogue-save').click();
    }`);
    await waitFor(() => settingsScript("!document.querySelector('#dialogue-reset').disabled"),
      'the saved model action dialogue');
    await settingsScript("document.querySelector('#dialogue-reset').click()");
    await waitFor(() => settingsScript("document.querySelector('#dialogue-lines').value === '全局测试台词'"),
      'restoring default dialogue for the avatar');
    await command({ type: 'configuration', operation: 'set', target: 'actions', value: {
      actions: { pet: { dialogue: ['全局摸摸台词'], models: {
        [status.model.modelKey]: { dialogue: ['角色摸摸台词'] },
      } } },
    } });
    await command({ type: 'show' });
    const speechCount = synthesisRequests.length;
    await command({ type: 'perform', action: 'pet', wait: false });
    const bubble = await waitFor(() => BrowserWindow.getAllWindows().find(window =>
      window.webContents.getURL() === 'va-app://desktop/bubble.html'), 'the pet dialogue bubble window');
    await waitFor(async () => bubble.isVisible() && await bubble.webContents.executeJavaScript(
      "document.querySelector('#bubble').textContent === '角色摸摸台词'"), 'the visible model-specific pet line');
    assert.equal(synthesisRequests.length, speechCount);
    await command({ type: 'stop' });
    await waitFor(() => !bubble.isVisible(), 'the dismissed pet dialogue');
    const chat = (operation, value) => settings.webContents.executeJavaScript(
      `window.va.localChat(${JSON.stringify(operation)}, ${JSON.stringify(value)})`);
    const changeAgent = value => command({ type: 'configuration', operation: 'set', target: 'agent', value });
    const getAgent = () => command({ type: 'configuration', operation: 'get', target: 'agent' });
    const beforeTransition = await getAgent();
    await changeAgent({ mode: 'off' });
    await checkPetClick(command, avatarWindow, waitFor);
    assert.equal((await getAgent()).mode, 'off');
    await changeAgent({ mode: 'local' });
    const marker = '并发切换验收人设';
    const promptWrite = Promise.withResolvers();
    const resumeWrite = Promise.withResolvers();
    const write = fs.writeFile;
    fs.writeFile = async (file, data, ...options) => {
      if (file === settingsPath + '.tmp' && data.includes(marker)) {
        promptWrite.resolve();
        await resumeWrite.promise;
      }
      return write(file, data, ...options);
    };
    syncBuiltinESMExports();
    const firstTransition = changeAgent({ mode: 'astrbot', prompt: marker });
    let secondTransition;
    try {
      await waitFor(() => Promise.race([promptWrite.promise.then(() => true), delay(25, false)]), 'the paused role prompt write');
      secondTransition = command({ type: 'integration', mode: 'local' });
      await delay(100);
      assert.equal(JSON.parse(await readFile(join(data, 'agent.json'), 'utf8')).mode, 'astrbot');
    } finally {
      fs.writeFile = write;
      syncBuiltinESMExports();
      resumeWrite.resolve();
      await Promise.allSettled([firstTransition, secondTransition]);
    }
    assert.equal((await firstTransition).mode, 'astrbot');
    assert.equal((await secondTransition).integration.mode, 'local');
    assert.equal((await getAgent()).mode, 'local');
    assert.equal((await chat('status')).provider, beforeTransition.localAgent.provider);
    assert.equal((await getAgent()).prompt, marker);
    assert.equal(JSON.parse(await readFile(join(data, 'agent.json'), 'utf8')).mode, 'local');
    await assert.rejects(changeAgent({ mode: 'off', localAgent: { cwd: join(profile, 'missing-work-directory') } }),
      { code: 'AGENT_WORKDIR' });
    assert.equal((await chat('status')).integration.mode, 'local');
    await changeAgent({ prompt: beforeTransition.prompt });
    await chat('bind', history);
    assert.equal((await chat('bind', bound)).sessionId, bound);
    const diagnostics = await command({ type: 'doctor' });
    assert.equal(diagnostics.target.sessionId, bound);
    assert.equal(diagnostics.ready, false);
    assert.ok(diagnostics.checks.some(check => check.id === 'agent' && check.code === 'AGENT_LAUNCH'));
    const saved = await readFile(sessionsPath, 'utf8');
    await waitFor(() => settings.webContents.executeJavaScript("!document.getElementById('agent-mic-language-panel').hidden"),
      'the macOS microphone language selector');
    await settings.webContents.executeJavaScript(`{
      const select = document.getElementById('agent-mic-language');
      select.value = 'en-US';
      select.dispatchEvent(new Event('change'));
    }`);
    await waitFor(async () => (await command({ type: 'configuration', operation: 'get', target: 'voice' })).agentMicLanguage === 'en-US',
      'the saved English microphone language');
    assert.equal((await chat('agent-voice-start')).enabled, true);
    assert.deepEqual(microphoneFlags, ['--agent-pcm', '--language', 'en-US']);
    let capturedBytes = 0;
    microphone.stdin.on('data', bytes => { capturedBytes += bytes.length; });
    const microphoneEvent = (type, text) => microphone.stdout.write(JSON.stringify({ type, text }) + '\n');
    microphoneEvent('ready');
    await waitFor(async () => (await chat('status')).voiceInput.canInterrupt, 'echo-cancelled listening');
    assert.equal((await changeAgent({ localAgent: { speakReplies: true } })).localAgent.speakReplies, true);
    assert.equal((await chat('status')).voiceInput.enabled, true);
    const localPreferences = await chat('configure', { speakReplies: false });
    assert.equal(localPreferences.speakReplies, false);
    assert.equal(localPreferences.voiceInput.enabled, true);
    assert.equal(localPreferences.sessionId, bound);
    await waitFor(() => capturedBytes >= 1280, 'PCM from the fake Chromium microphone');

    const previousAudioStarts = await evaluateAvatar('window.audioStarts');
    const previousAudioEnds = await evaluateAvatar('window.audioEnds');
    await command({ type: 'perform', speech, wait: false });
    await waitFor(() => evaluateAvatar(`window.audioStarts > ${previousAudioStarts}`), 'the second audio playback');
    const dancing = await command({ type: 'perform', action: 'dance-side' });
    microphoneEvent('user-partial', '测试停止朗读');
    assert.ok((await command({ type: 'status' })).speechPerformance);
    microphoneEvent('user-partial', '等等');
    await waitFor(async () => {
      const current = await command({ type: 'status' });
      assert.equal(current.performance?.id, dancing.id);
      return !current.speechPerformance;
    }, 'the barge-in to stop speech while dance continues');
    await waitFor(() => evaluateAvatar(`window.audioEnds > ${previousAudioEnds}`), 'the barge-in to stop audio playback');
    assert.equal((await chat('status')).voiceInput.interrupting, true);
    microphoneEvent('user-input', '等等，换个话题');
    await waitFor(async () => (await chat('status')).voiceInput.text === '等等，换个话题', 'final user transcript');
    const failed = await waitFor(async () => {
      const latest = (await command({ type: 'doctor' })).lastInteraction;
      return latest?.stage === 'failed' && latest;
    }, 'diagnostic sending failure');
    assert.deepEqual(failed.events.map(event => event.stage), ['recognized', 'waiting', 'failed']);
    assert.equal(failed.code, 'AGENT_LAUNCH');
    await command({ type: 'stop' });

    const evaluate = code => settings.webContents.executeJavaScript(code);
    await waitFor(() => evaluate(`(() => {
      const rows = Array.from(document.querySelectorAll('#session-history li'));
      const row = rows.find(item => item.querySelector('code')?.textContent === ${JSON.stringify(history)});
      const button = Array.from(row?.querySelectorAll('button') ?? [])
        .find(item => item.textContent === '打开并绑定');
      if (!button || button.disabled) return false;
      button.click();
      return true;
    })()`), 'the recorded session button');
    await waitFor(() => evaluate(
      "document.getElementById('chat-status')?.textContent.includes('找不到可执行的 Claude Code')"),
      'the launch error in settings');

    const after = await chat('status');
    assert.equal(after.sessionId, bound);
    assert.equal(after.voiceInput.enabled, true);
    assert.equal(after.voiceInput.canInterrupt, true);
    assert.equal(stops, 0);
    assert.equal(microphone.stdin.destroyed, false);
    assert.equal(await readFile(sessionsPath, 'utf8'), saved);
    await chat('agent-voice-stop');
    assert.equal(stops, 1);

    await command({ type: 'configuration', operation: 'set', target: 'agent', value: {
      mode: 'astrbot', channels: { astrbot: { target: 'fixture-room', speakReplies: false } },
    } });
    const reply = '这段回复会在挥手动作开始后立即出现，动作结束后字幕依然会保留一小会儿。';
    const presented = await command({ type: 'bot-present', platform: 'astrbot', origin: { target: 'fixture-room' },
      text: reply + '\n[[va action=wave]]' });
    assert.equal(presented.queued, true);
    const botDiagnostics = await command({ type: 'doctor' });
    assert.equal(botDiagnostics.ready, true);
    assert.equal(botDiagnostics.replyNarration, false);
    assert.equal(botDiagnostics.target.title, 'fixture-room');
    assert.ok(botDiagnostics.lastInteraction.events.some(event => event.stage === 'reply'));
    assert.ok(botDiagnostics.lastInteraction.events.some(event => event.stage === 'subtitle'));
    assert.ok(!JSON.stringify(botDiagnostics.lastInteraction).includes(reply));
    const animation = await command({ type: 'status' });
    assert.equal(animation.performance?.action, 'wave');
    assert.equal(animation.performance.hasSpeech, false);
    await waitFor(async () => {
      const current = await command({ type: 'status' });
      return current.performance?.id === animation.performance.id && current.speech === reply;
    }, 'the bot subtitle during the silent action');
    await waitFor(async () => {
      const current = await command({ type: 'status' });
      return current.performance?.id !== animation.performance.id && current.speech === reply;
    }, 'the same subtitle after the action ends');
    await command({ type: 'stop' });

    cameraGranted = false;
    await assert.rejects(command({ type: 'camera' }), { code: 'CAMERA_PERMISSION' });
    cameraGranted = true;
    const photo = await command({ type: 'camera' });
    assert.equal(photo.mime, 'image/jpeg');
    assert.equal(Buffer.from(photo.data, 'base64').readUInt16BE(), 0xffd8);
    assert.ok(photo.width > 1 && photo.height > 1 && Math.max(photo.width, photo.height) <= 1280);
    assert.equal(BrowserWindow.getAllWindows().some(window =>
      window.webContents.getURL() === 'va-app://desktop/camera.html'), false);

    const cameraAgent = join(profile, 'camera-agent.cjs');
    await writeFile(cameraAgent, `
      const assert = require('node:assert/strict');
      const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
      assert.equal(input.sessionId, null);
      assert.equal(input.image.mime, 'image/jpeg');
      assert.equal(Buffer.from(input.image.data, 'base64').readUInt16BE(), 0xffd8);
      console.log(JSON.stringify({ reply: '收到：' + input.message }));
    `);
    await command({ type: 'configuration', operation: 'set', target: 'agent', value: {
      localAgent: { custom: { command: '/usr/bin/env', args: ['node', cameraAgent] } },
    } });
    const answer = await command({ type: 'camera', agent: 'custom', question: '照片是什么？' });
    assert.equal(answer.reply, '收到：照片是什么？');
    assert.equal(answer.data, undefined);
    assert.equal((await command({ type: 'configuration', operation: 'get', target: 'agent' })).localAgent.provider, 'claude');

    const runCaptions = (target, value) => command({ type: 'configuration', operation: 'run', target, value });
    const idleCaptions = await runCaptions('system-captions-status');
    assert.equal(idleCaptions.supported, true);
    assert.equal(idleCaptions.phase, 'idle');
    assert.ok(idleCaptions.languages.includes('en-US'));
    assert.equal(systemCaptionHelper, undefined);
    const captionLanguages = { language: 'en-US', translateTo: 'zh-CN' };
    assert.equal((await runCaptions('system-captions-start', captionLanguages)).phase, 'starting');
    await waitFor(() => systemCaptionHelper, 'the system audio helper');
    assert.deepEqual(systemCaptionFlags, ['--system-audio', '--language', 'en-US', '--translate-to', 'zh-CN']);
    await waitFor(() => evaluate(`document.getElementById('system-captions-enabled').checked
      && document.getElementById('system-captions-language').value === 'en-US'
      && document.getElementById('system-captions-target').value === 'zh-CN'`), 'the externally configured caption languages in Settings');
    assert.equal((await runCaptions('system-captions-start', captionLanguages)).phase, 'starting');
    await assert.rejects(runCaptions('system-captions-start', { language: 'ja-JP' }), { code: 'CAPTIONS_ACTIVE' });
    const systemCaption = event => systemCaptionHelper.stdout.write(JSON.stringify(event) + '\n');
    systemCaption({ type: 'ready', message: '等待系统声音' });
    systemCaption({ type: 'caption', text: 'A system caption', final: true, cue: 1 });
    systemCaption({ type: 'translation', text: '系统字幕', cue: 1 });
    await waitFor(() => evaluate("document.getElementById('system-captions-translation').textContent.includes('系统字幕')"),
      'the first translated caption in Settings');
    systemCaption({ type: 'caption', text: 'The next sentence', final: false, cue: 2 });
    systemCaption({ type: 'translation', text: '系统字幕', cue: 1 });
    await waitFor(() => evaluate(`document.getElementById('system-captions-text').textContent === 'The next sentence'
      && document.getElementById('system-captions-translation').hidden`), 'the old translation to clear in Settings');
    await waitFor(async () => (await command({ type: 'status' })).speech === 'The next sentence',
      'the current caption is not overwritten by an older translation');
    systemCaption({ type: 'caption', text: 'The next sentence', final: true, cue: 2 });
    systemCaption({ type: 'translation', text: '下一句', cue: 2 });
    await waitFor(() => evaluate("document.getElementById('system-captions-translation').textContent.includes('下一句')"),
      'the matching translation to display in Settings');
    const { phase, text, translation } = await runCaptions('system-captions-status');
    assert.deepEqual({ phase, text, translation }, { phase: 'active', text: 'The next sentence', translation: '下一句' });

    await chat('integration', { mode: 'doubao-client' });
    assert.equal((await evaluate('window.va.systemCaptions()')).phase, 'active');
    await assert.rejects(chat('doubao-caption-start', { autoActions: true, listen: false }), /请先关闭/);
    assert.equal((await runCaptions('system-captions-stop')).phase, 'idle');
    await waitFor(() => systemCaptionHelper.signalCode === 'SIGTERM', 'the system audio helper to stop');
    assert.equal((await evaluate('window.va.systemCaptions()')).phase, 'idle');
    await waitFor(() => evaluate("!document.getElementById('system-captions-enabled').checked"), 'the stopped captions switch');
    await waitFor(() => evaluate(`(() => {
      const copy = document.getElementById('doubao-voice-copy');
      return copy && !copy.closest('section').hidden && !copy.disabled;
    })()`), 'the Doubao call prompt controls');
    assert.equal(await evaluate("document.getElementById('doubao-voice-context').disabled"), true);
    const { prompt } = await command({ type: 'configuration', operation: 'run', target: 'doubao-voice-prompt' });
    assert.match(prompt, /根据你在通话中的回复调整/);
    assert.doesNotMatch(prompt, /va act|va_perform|\[\[va/);
    const startCaption = () => chat('doubao-caption-start', { autoActions: true, listen: false });
    assert.equal((await startCaption()).phase, 'starting');
    await waitFor(() => evaluate("document.getElementById('doubao-caption-prompt-status').textContent.includes('已自动发送')"),
      'automatic Doubao prompt delivery');
    assert.equal((await startCaption()).phase, 'starting');
    assert.deepEqual(doubaoRequests.filter(request => request.op === 'send'),
      [{ op: 'send', route: 'fixture-doubao-chat', text: prompt }]);
    await command({ type: 'show' });
    const caption = text => doubaoCaptionHelper.stdout.write(JSON.stringify({ type: 'caption', text, final: true }) + '\n');
    const performed = async (field, id) => (await readFile(join(profile, 'logs', 'va.log'), 'utf8'))
      .trim().split('\n').some(line => {
        const entry = JSON.parse(line);
        return entry.event === 'doubao.performance_started' && entry.source === 'caption' && entry[field] === id;
      });
    caption('好呀，那我现在就用这个身体跳起来。');
    await waitFor(() => performed('action', 'dance-side'), 'rendering a dance from a natural Doubao caption');
    await command({ type: 'stop' });
    caption('那我让这个身体露出一个弯弯的笑眼。');
    await waitFor(() => performed('expression', 'smile'), 'rendering an expression from a natural Doubao caption');
    await command({ type: 'stop' });
    await command({ type: 'hide' });
    await chat('doubao-caption-stop');
    doubaoSendFails = true;
    await startCaption();
    await waitFor(() => evaluate("document.getElementById('doubao-caption-prompt-status').textContent.includes('已有草稿')"),
      'a Doubao prompt error while captioning remains on');
    assert.equal((await chat('status')).captions.phase, 'starting');
    await chat('doubao-caption-stop');

    const codexId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const codexSessions = join(process.env.CODEX_HOME, 'sessions');
    await mkdir(codexSessions, { recursive: true });
    const transcript = join(codexSessions, codexId + '.jsonl');
    const record = data => JSON.stringify(data) + '\n';
    const turn = (type, turn_id, last_agent_message) =>
      record({ type: 'event_msg', payload: { type, turn_id, last_agent_message } });
    await writeFile(transcript, record({ type: 'session_meta', payload: { id: codexId, cwd: profile } })
      + turn('task_started', 'bind-turn'));
    await setDesktop({ quietInMeetings: false, quietWhileFocused: false });
    await command({ type: 'configuration', operation: 'set', target: 'agent', value: {
      localAgent: { speakReplies: true, replyNarration: 'full' },
    } });
    const binding = await command({ type: 'configuration', operation: 'run', target: 'chat-bind-current', value: { id: codexId } });
    assert.equal(binding.sessionId, codexId);
    assert.equal(binding.provider, 'codex');
    const log = join(profile, 'logs', 'va.log');
    const beforeReplies = (await readFile(log, 'utf8')).split('\n').filter(Boolean).length;
    const firstSentence = '这是绑定后应正常朗读的回复 :party_parrot: 🎉，第一段要马上开始播放。';
    const secondSentence = '接下来是 VA 的第二段 (๑•̀ᴗ•́)و，它会在第一段播放时提前准备好。';
    const firstAudio = '这是绑定后应正常朗读的回复，第一段要马上开始播放。';
    const secondAudio = '接下来是 VA 的第二段，它会在第一段播放时提前准备好。';
    const finalSentence = '最后这句话用于检查后续的字幕也能正确显示。';
    const normalReply = firstSentence + secondSentence + finalSentence;
    const [audioStartsBeforeReply, audioEndsBeforeReply] = await evaluateAvatar('[window.audioStarts, window.audioEnds]');
    await appendFile(transcript, turn('task_complete', 'bind-turn', '绑定成功。\n[[va action=wave]]')
      + turn('task_started', 'regular-turn') + turn('task_complete', 'regular-turn', normalReply + '\n[[va action=dance-side]]'));
    await waitFor(async () => {
      const current = await command({ type: 'status' });
      return current.performance?.action === 'dance-side' && current.speech === normalReply;
    }, 'the regular Codex reply with a dance after a silent binding');
    const replyLogs = async () => (await readFile(log, 'utf8')).split('\n').filter(Boolean)
      .slice(beforeReplies).map(line => JSON.parse(line));
    await waitFor(async () => (await replyLogs()).some(entry => entry.event === 'speech.ready'),
      'speech synthesis for the normal Codex reply');
    await waitFor(() => synthesisRequests.includes(secondAudio), 'the next sentence requested for synthesis');
    assert.equal(await evaluateAvatar(
      `window.audioStarts === ${audioStartsBeforeReply + 1} && window.audioEnds === ${audioEndsBeforeReply}`), true);
    assert.ok(synthesisRequests.includes(firstAudio));
    assert.ok(!synthesisRequests.some(text => /party_parrot|🎉|๑•/u.test(text)));
    assert.ok(subtitlePages.includes(firstSentence));
    assert.equal((await command({ type: 'status' })).performance?.action, 'dance-side');
    await waitFor(() => subtitlePages.includes(secondSentence), 'subtitles moving to the second sentence');
    await waitFor(() => evaluateAvatar(`window.audioStarts >= ${audioStartsBeforeReply + 2}`), 'the second sentence playing');
    assert.deepEqual((await replyLogs()).filter(entry => entry.event === 'performance.started' && entry.source === 'local-agent')
      .map(entry => entry.action), ['dance-side', 'idle']);
    await command({ type: 'stop' });

    const deepseekId = 'session-' + codexId;
    const deepseekSession = join(process.env.DSH_HOME, 'sessions', 'workspace', deepseekId);
    await mkdir(deepseekSession, { recursive: true });
    await writeFile(join(deepseekSession, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(
      record({ type: 'session', id: deepseekId, cwd: profile })
      + record({ type: 'turn/start', data: { turn: 1 } })
      + record({ type: 'user/message', time: Date.now(), data: {
        role: 'user', content: [{ type: 'text', text: 'VA 快速使用\n\n请绑定这条会话。' }],
      } }))));
    const { bindCurrentDeepSeek } = await import(pathToFileURL(join(root, 'lib', 'current-deepseek.js')).href);
    const deepseekBinding = await bindCurrentDeepSeek();
    assert.equal(deepseekBinding.sessionId, deepseekId);
    assert.equal(deepseekBinding.provider, 'deepseekharness');
    const deepseekStatus = await chat('status');
    assert.equal(deepseekStatus.sessionId, deepseekId);
    assert.equal(deepseekStatus.cwd, profile);
    assert.equal(deepseekStatus.speakReplies, true);

    const localPerf = async () => (await replyLogs()).filter(entry => entry.event === 'performance.started' && entry.source === 'local-agent');
    const deepseekReply = (turn, text) => record({ type: 'assistant/message', data: {
      turn, message: { role: 'assistant', content: [{ type: 'text', text }] },
    } }) + record({ type: 'turn/end', data: { turn, reason: { kind: 'completed' } } });
    const deepseekNormal = '这是 DeepSeek 绑定后的正常回复。';
    await appendFile(join(deepseekSession, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(
      deepseekReply(1, 'DeepSeek 已经绑定。') + deepseekReply(2, deepseekNormal))));
    await waitFor(async () => (await command({ type: 'status' })).speech === deepseekNormal,
      'the normal DeepSeek reply after a silent quick binding');
    assert.equal((await localPerf()).length, 3);
    await command({ type: 'stop' });

    const claudeSessions = join(process.env.CLAUDE_CONFIG_DIR, 'projects', '-fixture');
    const claudeFile = join(claudeSessions, bound + '.jsonl');
    const claudeUser = content => record({ type: 'user', message: { role: 'user', content } });
    const claudeReply = (id, text) => record({ type: 'assistant', message: {
      id, stop_reason: 'end_turn', content: [{ type: 'text', text }],
    } });
    await mkdir(claudeSessions, { recursive: true });
    await writeFile(claudeFile, claudeUser('请绑定 VA。'));
    await command({ type: 'configuration', operation: 'set', target: 'agent', value: { localAgent: { provider: 'claude' } } });
    const claudeBinding = await command({ type: 'configuration', operation: 'run', target: 'chat-bind', value: { id: bound } });
    assert.equal(claudeBinding.sessionId, bound);
    const claudeNormal = '这是 Claude 绑定后的正常回复。';
    await appendFile(claudeFile, claudeUser([{ type: 'tool_result' }]) + claudeReply('bound', 'Claude 已绑定。')
      + claudeUser('继续聊天。') + claudeReply('normal', claudeNormal));
    await waitFor(async () => (await command({ type: 'status' })).speech === claudeNormal,
      'the normal Claude reply after a silent binding');
    assert.equal((await localPerf()).length, 4);
    await command({ type: 'stop' });

    const config = (operation, target, value) => command({ type: 'configuration', operation, target, value });
    assert.deepEqual((await config('get', 'model-voice')).model, { id: 'va-cover' });
    assert.equal((await config('get', 'model-voice')).custom, false);
    await evaluate(`document.getElementById('tab-voice').click();
      document.querySelector('#voice-scope [data-choice="model"]').click();`);
    const voiceSummary = expected => evaluate(`document.getElementById('model-voice-summary').textContent.includes(${JSON.stringify(expected)})`);
    await waitFor(() => voiceSummary('跟随全局默认音色'), 'the current role voice editor');
    assert.equal((await config('set', 'model-voice', { voice: { provider: 'system', systemVoice: '' } })).custom, true);
    await waitFor(() => voiceSummary('使用专属音色'), 'the custom voice badge');
    assert.equal((await config('get', 'voice')).systemVoice, 'Tingting');

    async function checkPreview(scope, voice) {
      const previous = synthesisVoices.length;
      const preview = config('run', 'voice-preview', { scope }).catch(error => error);
      await waitFor(() => synthesisVoices.length > previous, 'preview synthesis with scope ' + scope);
      assert.equal(synthesisVoices[previous], voice);
      await command({ type: 'stop' });
      assert.equal((await preview).code, 'CANCELED');
    }
    await checkPreview('model', '');
    await checkPreview('global', 'Tingting');

    const anotherModel = join(profile, '另一个角色.vrm');
    await writeFile(anotherModel, await readFile(status.model.path));
    await config('set', 'model', { path: anotherModel });
    await waitFor(() => voiceSummary('另一个角色.vrm · 跟随全局默认音色'), 'the new role fallback');
    const beforeSwitchBack = await config('get', 'model-voice');
    assert.deepEqual(beforeSwitchBack.model, { path: anotherModel });
    assert.equal(beforeSwitchBack.voice.systemVoice, 'Tingting');
    await writeFile(join(profile, '另一个角色.voice.json'), JSON.stringify({ provider: 'system', systemVoice: '' }));
    assert.equal((await config('set', 'model-voice', { model: { id: 'va-cover' }, voice: { systemVoice: '' } })).custom, true);
    await config('set', 'model', { id: 'va-cover' });
    await waitFor(() => voiceSummary('VA 封面角色 · 使用专属音色'), 'the saved voice restored after switching back');
    assert.equal((await config('get', 'model-voice')).voice.systemVoice, '');
    await evaluate("document.getElementById('model-voice-mode').click()");
    await waitFor(() => voiceSummary('VA 封面角色 · 跟随全局默认音色'), 'the default voice restored in settings');
    assert.equal((await config('get', 'model-voice')).voice.systemVoice, 'Tingting');
    await config('set', 'model', { path: anotherModel });
    await waitFor(() => voiceSummary('另一个角色.vrm · 使用专属音色'), 'the imported role voice file');
    await checkPreview('model', '');
    await config('set', 'model-voice', { voice: null });
    await checkPreview('model', 'Tingting');
    await config('set', 'model', { id: 'va-cover' });

    const referencePcm = Buffer.alloc(14400);
    const { pcmToWav } = await import(pathToFileURL(join(root, 'desktop', 'speech.js')).href);
    const referenceWav = pcmToWav([referencePcm], referencePcm.length, 24_000);
    const referencePath = join(profile, 'voice-reference.wav');
    await writeFile(referencePath, referenceWav);
    const referenceRequests = [];
    const gptPreviewLanguages = [];
    const fixtureFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      if (!['http://127.0.0.1:9880/tts', 'http://127.0.0.1:50000/inference_zero_shot'].includes(url)) {
        return fixtureFetch(url, init);
      }
      referenceRequests.push(url);
      if (url.endsWith('/tts')) {
        const request = JSON.parse(init.body);
        gptPreviewLanguages.push(request.text_lang);
        assert.equal(request.text_lang, request.text.startsWith('Hello') ? 'en' : 'zh');
        assert.equal(request.prompt_text, '');
      } else {
        assert.equal(init.body.get('prompt_text'), '你好，这是参考录音。');
        assert.match(init.body.get('tts_text'), /^嗨/u);
      }
      const audio = url.endsWith('/tts') ? referenceWav : referencePcm;
      const starts = await evaluateAvatar('window.audioStarts');
      return new Response(new ReadableStream({
        async start(controller) {
          controller.enqueue(audio.subarray(0, 12001));
          await waitFor(() => evaluateAvatar(`window.audioStarts > ${starts}`), 'voice starts before EOF');
          controller.enqueue(audio.subarray(12001));
          controller.close();
        },
      }));
    };
    try {
      await evaluate(`document.querySelector('#voice-scope [data-choice="global"]').click();`);
      for (const provider of ['gpt-sovits', 'cosyvoice2']) {
        const previewInEnglish = provider === 'gpt-sovits';
        await config('set', 'desktop', { language: previewInEnglish ? 'en' : 'zh-CN' });
        assert.equal(await evaluate(`(() => {
          const provider = ${JSON.stringify(provider)};
          document.querySelector('#voice-provider [data-choice="' + provider + '"]').click();
          const form = document.querySelector('form[data-reference-voice="' + provider + '"]');
          if (form.hidden || !form.elements.endpoint.value || form.elements.endpoint.disabled || form.elements.referenceText) return false;
          form.elements.referenceAudio.value = ${JSON.stringify(referencePath)};
          document.getElementById('voice-preview').click();
          return true;
        })()`), true);
        const previewStatus = previewInEnglish ? 'Voice preview complete.' : '试听完成。';
        await waitFor(() => evaluate(`document.getElementById('voice-status').textContent === ${JSON.stringify(previewStatus)}`),
          'the unsaved ' + provider + ' preview');
        assert.equal((await config('get', 'voice')).provider, provider === 'gpt-sovits' ? 'system' : 'gpt-sovits');
        await evaluate(`document.querySelector('form[data-reference-voice="${provider}"]').requestSubmit()`);
        await waitFor(async () => (await config('get', 'voice')).provider === provider, 'the saved ' + provider + ' tab');
        await config('set', 'desktop', { language: 'zh-CN' });
        const preview = await config('run', 'voice-preview', { scope: 'global' });
        assert.match(preview.speech, /^嗨/u);
        assert.equal(preview.voiceWarning, undefined);
        assert.equal(preview.completed, true);
      }
      assert.deepEqual(referenceRequests, ['http://127.0.0.1:9880/tts', 'http://127.0.0.1:9880/tts',
        'http://127.0.0.1:50000/inference_zero_shot']);
      assert.deepEqual(gptPreviewLanguages, ['en', 'zh']);
    } finally {
      globalThis.fetch = fixtureFetch;
      await config('set', 'voice', { provider: 'system' });
    }

    const agy = join(profile, 'agy');
    const agyId = '7e48ca9a-bd60-41fc-a9ac-bf45085fbfe8';
    const agyReply = '你好，我是你的桌面搭档。';
    await writeFile(agy, [
      '#!/bin/sh',
      'if [ "$1" = acp ]; then',
      '  IFS= read -r init || exit 1',
      `  printf '%s\\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentCapabilities":{"sessionCapabilities":{"resume":{},"close":{}}}}}'`,
      '  IFS= read -r resume || exit 1',
      `  case "$resume" in *'${agyId}'*) ;; *) exit 1 ;; esac`,
      `  printf '%s\\n' '{"jsonrpc":"2.0","id":2,"result":{}}'`,
      '  IFS= read -r close || exit 1',
      `  printf '%s\\n' '{"jsonrpc":"2.0","id":3,"result":{}}'`,
      '  exit 0',
      'fi',
      'cat > antigravity-input.json',
      `test "$*" = '--input-format stream-json --output-format stream-json --mode default --conversation ${agyId}' || exit 1`,
      `printf '%s\\n' '${JSON.stringify({ event: 'result', result: {
        conversation_id: agyId, status: 'SUCCESS', response: agyReply + '\n[[va action=wave]]',
      } })}'`,
    ].join('\n'), { mode: 0o700 });
    await config('set', 'agent', { localAgent: { cwd: profile, antigravity: { command: agy } } });
    await evaluate(`document.getElementById('tab-agent').click();
      document.querySelector('#providers [data-choice="antigravity"]').click();`);
    await waitFor(async () => (await chat('status')).provider === 'antigravity', 'selecting Antigravity in settings');
    await waitFor(() => evaluate("!document.getElementById('antigravity-binding-help').hidden"), 'the Antigravity binding help');
    assert.equal((await config('get', 'agent')).localAgent.antigravity.command, agy);
    assert.equal((await config('run', 'chat-bind', { id: agyId })).sessionId, agyId);
    await waitFor(() => evaluate("Array.from(document.querySelectorAll('#session-history button')).some(button => button.textContent === '在终端打开')"),
      'a separate Antigravity open button');
    const antigravityCheck = await command({ type: 'doctor' });
    assert.equal(antigravityCheck.target.sessionId, agyId);
    assert.ok(antigravityCheck.checks.some(check => check.id === 'agent' && check.status === 'ok'));
    const agyTurn = await command({ type: 'chat', message: '打个招呼吧', speak: true });
    assert.equal(agyTurn.reply, agyReply);
    assert.equal(agyTurn.sessionId, agyId);
    assert.equal(agyTurn.spoken, true);
    await waitFor(async () => {
      const state = await command({ type: 'status' });
      return state.speech === agyReply && state.performance?.action === 'wave';
    }, 'the Antigravity reply and action');
    await waitFor(() => synthesisRequests.includes(agyReply), 'speech synthesis for Antigravity');
    const agyInput = JSON.parse(await readFile(join(profile, 'antigravity-input.json'), 'utf8'));
    assert.equal(agyInput.event, 'user');
    assert.match(agyInput.message.content, /\n\n用户消息：\n打个招呼吧$/u);
    await command({ type: 'stop' });

    await evaluate("document.getElementById('tab-avatar').click(); document.getElementById('role-prompt').value = '尚未保存的人设';");
    await evaluate(`{
      const select = document.getElementById('interface-language');
      select.value = 'en';
      select.dispatchEvent(new Event('change'));
    }`);
    await waitFor(() => evaluate("document.documentElement.lang === 'en' && document.title === 'VA Settings'"), 'the English settings');
    assert.equal(await evaluate("document.getElementById('role-prompt').value"), '尚未保存的人设');
    assert.equal(await evaluate("document.getElementById('tab-models').textContent"), 'Model Library');
    assert.equal(await evaluate("document.getElementById('tab-alerts').textContent"), 'Agent alerts');
    assert.deepEqual(await evaluate("Array.from(document.getElementById('quiet-focused').options, o => o.textContent)"), ['On', 'Off']);
    assert.equal(await evaluate("document.getElementById('quiet-focused').value"), 'false');
    await waitFor(() => controls.webContents.executeJavaScript(
      "document.getElementById('stop-speaking').getAttribute('aria-label') === 'Stop narration'"), 'the English avatar controls');
    await waitFor(async () => JSON.parse(await readFile(join(data, 'settings.json'), 'utf8')).language === 'en',
      'the saved interface language');
    const englishPrompt = (await command({ type: 'prompt' })).prompt;
    assert.match(englishPrompt, /Reply in English for this turn/u);
    assert.match(englishPrompt, /Actions supported by the current model/u);
    await command({ type: 'chat', message: 'Keep the same session.', speak: false });
    const englishInput = JSON.parse(await readFile(join(profile, 'antigravity-input.json'), 'utf8'));
    assert.match(englishInput.message.content, /Reply in English for this turn[^\n]+\n\nUser message:\nKeep the same session\.$/u);
    assert.doesNotMatch(englishInput.message.content, /尚未保存的人设|用简短、口语化的中文/u);
    await evaluate("document.getElementById('tab-agent').click(); document.getElementById('check-connection').click()");
    await waitFor(() => evaluate("document.getElementById('diagnostic-checks').textContent.includes('Found the Antigravity command.')"),
      'the English connection diagnostics');
    await config('set', 'desktop', { language: 'zh-CN' });
    await waitFor(() => evaluate("document.documentElement.lang === 'zh-CN' && document.title === 'VA 设置'"), 'switching back to Chinese');
    assert.equal(await evaluate("document.getElementById('role-prompt').value"), '尚未保存的人设');
    assert.equal(await evaluate("document.getElementById('tab-models').textContent"), '模型库');
    assert.ok((await evaluate("document.getElementById('diagnostic-checks').textContent")).includes('Antigravity 命令已找到。'));
    assert.match((await command({ type: 'prompt', style: 'voice' })).prompt, /本轮默认用简体中文回复/u);
    assert.equal((await config('get', 'voice')).agentMicLanguage, 'en-US');
    await config('set', 'desktop', { language: 'en' });
    await config('set', 'agent', { mode: 'astrbot', channels: { astrbot: { target: 'fixture-room' } } });
    const askBot = text => command({ type: 'bot-input', platform: 'astrbot', origin: { target: 'fixture-room' }, text });
    assert.equal((await askBot('Could you wave?')).reply, 'Sure, look over here.');
    assert.equal((await askBot('Please dance.')).reply, 'Here comes a dance!');
    await command({ type: 'stop' });

    await command({ type: 'settings' });
    await waitFor(() => settings.isVisible(), 'the visible settings window');
    const workArea = screen.getDisplayMatching(settings.getBounds()).workArea;
    settings.setPosition(workArea.x + 40, workArea.y + 40);
    const scroll = await evaluate("document.getElementById('tab-performance').click(); window.scrollTo(0, 150); Math.round(window.scrollY)");
    assert.ok(scroll > 0);
    await waitFor(async () => {
      const { settingsView } = JSON.parse(await readFile(join(data, 'settings.json'), 'utf8'));
      return settingsView?.section === 'performance' && settingsView.scroll === scroll;
    }, 'the saved settings tab and scroll');
    const { x, y } = settings.getNormalBounds();
    settings.close();
    await waitFor(() => settings.isDestroyed(), 'the settings window to close');
    await command({ type: 'settings' });
    const reopenedSettings = await waitFor(() => BrowserWindow.getAllWindows().find(window =>
      window.webContents.getURL() === 'va-app://desktop/settings.html' && window.isVisible()), 'the reopened settings window');
    assert.deepEqual(reopenedSettings.getPosition(), [x, y]);
    await waitFor(() => reopenedSettings.webContents.executeJavaScript(
      `document.getElementById('tab-performance').getAttribute('aria-selected') === 'true' && Math.round(window.scrollY) === ${scroll}`),
    'the restored settings tab and scroll');
    assert.deepEqual(await reopenedSettings.webContents.executeJavaScript(
      "Array.from(document.querySelectorAll('#voice-provider button'), button => [button.dataset.choice, button.textContent])"),
    [['system', 'System voices'], ['zipvoice', 'ZipVoice'], ['gpt-sovits', 'GPT-SoVITS'], ['cosyvoice2', 'CosyVoice2']]);

    childProcess.spawn = spawn;
    childProcess.execFile = execFile;
    syncBuiltinESMExports();
    hook.deregister();
    microphone.stdout.end();
  };
}

function fail(error) {
  console.error(error);
  app.exit(1);
}

try {
  const verify = await prepare();
  void verify().then(() => app.exit(0), fail);
} catch (error) {
  fail(error);
}

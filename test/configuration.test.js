import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { configCatalog, mergeConfigEntries, parseConfigCommand } from '../lib/configuration.js';
import { agentConfigSnapshot, legacyAgentPrompt, normalizeAgentConfig, patchAgentConfig,
  removeLegacyAgentPrompts } from '../desktop/agent-settings.js';
import { compilePerformance } from '../desktop/performance-config.js';
import { modelVoiceKey, modelVoiceProfile, readModelVoiceProfile, storedModelVoice, voiceForModel } from '../desktop/model-voice.js';
import { readSettings, settingsWriter } from '../desktop/config.js';
import { translate } from '../desktop/i18n.js';

test('CLI and MCP catalog examples validate with the shared configuration schema', () => {
  const { sections, operations } = configCatalog();
  for (const [target, { example }] of Object.entries(sections)) {
    assert.equal(parseConfigCommand({ operation: 'get', target }).target, target);
    assert.doesNotThrow(() => parseConfigCommand({ operation: 'set', target, value: example }));
  }
  for (const [target, { example }] of Object.entries(operations)) {
    assert.doesNotThrow(() => parseConfigCommand({ operation: 'run', target, value: example }));
  }
  assert.equal(Object.hasOwn(operations, 'voice-reference'), false);
  assert.equal(Object.hasOwn(operations, 'api-profile'), false);
  assert.equal(Object.hasOwn(operations, 'doubao-realtime-open'), false);
  assert.throws(() => parseConfigCommand({ operation: 'set', target: 'agent', value: { mode: 'api' } }),
    { code: 'CONFIG_VALUE' });
  assert.throws(() => parseConfigCommand({ operation: 'set', target: 'agent',
    value: { localAgent: { allowMultipleSessions: 'true' } } }), { code: 'CONFIG_VALUE' });
  assert.throws(() => parseConfigCommand({ operation: 'run', target: 'voice-reference' }), { code: 'CONFIG_COMMAND' });
  assert.throws(() => parseConfigCommand({ operation: 'set', target: 'desktop', value: { scale: 39 } }), { code: 'CONFIG_VALUE' });
  assert.throws(() => parseConfigCommand({ operation: 'set', target: 'desktop', value: { modelPath: 'x' } }), { code: 'CONFIG_VALUE' });
  const micLanguage = agentMicLanguage => parseConfigCommand({ operation: 'set', target: 'voice', value: { agentMicLanguage } });
  if (process.platform === 'darwin') assert.equal(micLanguage('en-US').value.agentMicLanguage, 'en-US');
  else assert.throws(() => micLanguage('en-US'), { code: 'CONFIG_VALUE' });
  assert.throws(() => micLanguage('unknown'), { code: 'CONFIG_VALUE' });
  assert.throws(() => parseConfigCommand({ operation: 'set', target: 'constructor', value: {} }), { code: 'CONFIG_COMMAND' });
});

test('actions patches preserve existing options and remove specified overrides', () => {
  const before = { wave: { seconds: 3 }, 'quick-bow': { label: '快速鞠躬', motion: 'bow', seconds: 2 } };
  const actions = mergeConfigEntries(before, { wave: { label: '挥挥手' }, 'quick-bow': null });
  const result = compilePerformance({ actions });
  assert.equal(result.actions.wave.seconds, 3);
  assert.equal(result.actions.wave.label, '挥挥手');
  assert.equal(Object.hasOwn(result.actions, 'quick-bow'), false);
  assert.equal(before['quick-bow'].seconds, 2);
});

test('agent activity labels default to off and respect saved preferences', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-agent-activity-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'settings.json');
  const save = settingsWriter(path);
  assert.equal((await readSettings(path)).showAgentActivity, false);
  await save({ scale: 83 });
  assert.equal((await readSettings(path)).showAgentActivity, false);
  for (const showAgentActivity of [true, false]) {
    await save({ showAgentActivity });
    assert.equal((await readSettings(path)).showAgentActivity, showAgentActivity);
  }
});

test('interface language is validated and round-trips without losing other desktop settings', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'va-language-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'settings.json');
  const parse = language => parseConfigCommand({ operation: 'set', target: 'desktop', value: { language } }).value;
  const save = settingsWriter(path);
  assert.equal((await readSettings(path)).language, 'zh-CN');
  await writeFile(path, JSON.stringify({ scale: 83, rolePrompt: '保留角色人设', view: 'portrait',
    theme: 'old-theme', screenInterval: 59, screenSource: 'local', windowPosition: { x: -1200, y: 80 } }));
  const original = await readSettings(path);
  assert.equal(original.language, 'zh-CN');
  assert.equal(original.theme, 'default');
  assert.equal(original.scale, 83);
  assert.equal(original.view, 'portrait');
  assert.equal(original.screenInterval, 60);
  assert.equal(original.screenSource, 'local');
  assert.equal(original.rolePrompt, '保留角色人设');
  assert.deepEqual(original.windowPosition, { x: -1200, y: 80 });
  for (const language of ['en', 'zh-CN']) {
    await save({ ...original, ...parse(language) });
    assert.deepEqual(await readSettings(path), { ...original, language });
  }
  assert.throws(() => parse('en-US'), { code: 'CONFIG_VALUE' });
  await save({ ...original, language: 'unknown' });
  assert.equal((await readSettings(path)).language, 'zh-CN');
  assert.equal(translate('en', '当前会话：{0}', '设置'), 'Current session: 设置');
  assert.equal(translate('zh-CN', '当前会话：{0}', '设置'), '当前会话：设置');
});

test('a model voice file travels with its recording and respects local voice overrides', async t => {
  const temporary = await mkdtemp(join(tmpdir(), 'va-model-voice-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const root = await realpath(temporary);
  const folder = join(root, 'model');
  await mkdir(folder);
  const model = join(folder, 'Paul.vrm');
  const audio = join(folder, 'paul.wav');
  const settings = join(folder, 'Paul.voice.json');
  const key = modelVoiceKey({ path: model });
  const global = { provider: 'system', systemVoice: 'Default', zipvoice: { threads: 4 } };
  assert.equal(await readModelVoiceProfile(model), undefined);
  await writeFile(audio, '');
  const writeProfile = (zipvoice, provider = 'zipvoice') => writeFile(settings, JSON.stringify({ provider, zipvoice }));
  await writeProfile({ referenceAudio: 'paul.wav', referenceText: '参考录音' });
  const profile = await readModelVoiceProfile(model);
  assert.deepEqual(voiceForModel(global, key, profile).zipvoice,
    { threads: 4, referenceAudio: audio, referenceText: '参考录音' });
  assert.equal(voiceForModel({ ...global, modelVoices: { [key]: null } }, key, profile).provider, 'system');
  const localOverride = { provider: 'system', systemVoice: 'Local override' };
  assert.equal(voiceForModel({ ...global, modelVoices: { [key]: localOverride } }, key, profile).systemVoice,
    localOverride.systemVoice);

  await writeFile(join(root, 'outside.wav'), '');
  await writeProfile({ referenceAudio: '../outside.wav' }, 'system');
  await assert.rejects(readModelVoiceProfile(model), /必须位于模型目录内/);
  await writeProfile({ referenceAudio: audio });
  await assert.rejects(readModelVoiceProfile(model), /需要使用相对路径/);
});

test('desktop coordinates support multiple displays and model preview accepts exactly one source', () => {
  const position = value => parseConfigCommand({ operation: 'set', target: 'desktop', value: { windowPosition: value } });
  assert.deepEqual(position({ x: -1200, y: 80 }).value.windowPosition, { x: -1200, y: 80 });
  assert.equal(position(null).value.windowPosition, null);
  for (const value of [{ x: 0 }, { x: 2.5, y: 0 }, { x: 2 ** 31, y: 0 }]) {
    assert.throws(() => position(value), { code: 'CONFIG_VALUE' });
  }
  const preview = value => parseConfigCommand({ operation: 'run', target: 'model-preview', value });
  assert.deepEqual(preview({ path: '/tmp/avatar.vrm' }).value, { path: '/tmp/avatar.vrm' });
  assert.deepEqual(preview({ id: 'va-cover' }).value, { id: 'va-cover' });
  for (const value of [{}, { id: 'va-cover', path: '/tmp/avatar.vrm' }, { path: ' ' }]) {
    assert.throws(() => preview(value), { code: 'CONFIG_VALUE' });
  }
});

test('CLI and MCP accept ZipVoice reference audio, transcript and runtime paths', () => {
  const zipvoice = { python: 'tts/.venv/bin/python', modelDirectory: 'tts/model',
    referenceAudio: 'tts/voice.wav', referenceText: '你好，我在这里。' };
  const value = { provider: 'zipvoice', zipvoice };
  const request = { operation: 'set', target: 'voice', value };
  assert.deepEqual(parseConfigCommand(request), request);
  assert.throws(() => parseConfigCommand({ ...request, value: { zipvoice: { referenceAudio: 'bad\0path' } } }),
    { code: 'CONFIG_VALUE' });
  assert.throws(() => parseConfigCommand({ ...request, value: { provider: 'matcha' } }), { code: 'CONFIG_VALUE' });
});

test('role voice settings share the global runtime and keep their own reference audio', () => {
  const cover = modelVoiceKey({ id: 'va-cover' });
  const global = { provider: 'system', systemVoice: 'Default', modelVoices: {},
    zipvoice: { python: '/shared/python', modelDirectory: '/shared/models', referenceAudio: '', referenceText: '' } };
  assert.equal(voiceForModel(global, cover), global);
  const voice = { provider: 'zipvoice', zipvoice: { referenceAudio: '/models/voice.wav', referenceText: '你好。' } };
  const set = value => parseConfigCommand({ operation: 'set', target: 'model-voice', value }).value;
  assert.deepEqual(set({ model: { id: 'va-cover' }, voice }), { model: { id: 'va-cover' }, voice });
  assert.deepEqual(set({ voice: null }), { voice: null });
  assert.deepEqual(storedModelVoice({ ...voice, volc: { speaker: 'legacy' } }), voice);
  assert.equal(storedModelVoice({ provider: 'volc', volc: { speaker: 'legacy' } }), null);
  for (const value of [{ voice: { volc: { apiKey: 'test-key' } } }, { voice: { zipvoice: { python: '/another/python' } } },
    { model: { id: 'va-cover', path: '/models/model.vrm' }, voice: null }]) {
    assert.throws(() => set(value), { code: 'CONFIG_VALUE' });
  }
  global.modelVoices[cover] = modelVoiceProfile(global, voice);
  const voiceAtActivation = voiceForModel(global, cover);
  assert.deepEqual(voiceAtActivation.zipvoice, { ...global.zipvoice, ...voice.zipvoice });
  assert.equal(Object.hasOwn(global.modelVoices[cover].zipvoice, 'python'), false);
  global.modelVoices[cover] = modelVoiceProfile(global, { provider: 'system' });
  assert.equal(voiceAtActivation.provider, 'zipvoice');
  assert.equal(voiceForModel(global, cover).provider, 'system');
});

test('reference TTS settings support both global services and role-specific recordings', () => {
  const set = (target, value) => parseConfigCommand({ operation: 'set', target, value }).value;
  for (const provider of ['gpt-sovits', 'cosyvoice2']) {
    const settings = { endpoint: 'http://127.0.0.1:50000/tts', referenceAudio: '/voice.wav', referenceText: '录音原文' };
    assert.deepEqual(set('voice', { provider, [provider]: settings }), { provider, [provider]: settings });
    assert.throws(() => set('voice', { [provider]: { endpoint: 'file:///example' } }), { code: 'CONFIG_VALUE' });
    assert.throws(() => set('model-voice', { voice: { [provider]: { endpoint: settings.endpoint } } }), { code: 'CONFIG_VALUE' });
    const voice = { provider, [provider]: { referenceAudio: '/role.wav', referenceText: '当前角色' } };
    const base = { [provider]: settings, zipvoice: { referenceAudio: '', referenceText: '' } };
    const profile = modelVoiceProfile(base, set('model-voice', { voice }).voice);
    assert.deepEqual(profile[provider], voice[provider]);
    assert.deepEqual(voiceForModel({ ...base, modelVoices: { cover: profile } }, 'cover')[provider],
      { ...voice[provider], endpoint: settings.endpoint });
  }
});

test('system captions accept a source language and optional translation into a different language', () => {
  const start = value => parseConfigCommand({ operation: 'run', target: 'system-captions-start', value }).value;
  assert.deepEqual(start({ language: 'en-US' }), { language: 'en-US', translateTo: '' });
  assert.deepEqual(start({ language: 'en-US', translateTo: 'zh-CN' }), { language: 'en-US', translateTo: 'zh-CN' });
  for (const value of [{}, { language: 'unsupported' }, { language: 'en-US', translateTo: 'en-US' }]) {
    assert.throws(() => start(value), { code: 'CONFIG_VALUE' });
  }
});

test('agent updates preserve inactive channels and store the role prompt apart from agent configuration', async () => {
  const before = {
    mode: 'local',
    localAgent: { provider: 'codex', prompt: '原来的指令', codex: { command: 'codex', model: 'old' } },
    channels: { astrbot: { target: 'test' } },
    language: { baseUrl: 'https://old.example.invalid/v1', apiKey: 'fixture-secret', model: 'text' },
  };
  const value = {
    localAgent: { codex: { model: 'new' } },
    channels: { openclaw: { target: 'other', channel: 'telegram' } },
    doubaoClient: { autoActions: false },
  };
  const next = await patchAgentConfig(before, value, process.cwd());
  assert.equal(next.mode, 'local');
  assert.equal(next.localAgent.codex.command, 'codex');
  assert.equal(next.localAgent.codex.model, 'new');
  assert.equal(agentConfigSnapshot(before).localAgent.allowMultipleSessions, undefined);
  assert.equal(agentConfigSnapshot(next).localAgent.allowMultipleSessions, undefined);
  assert.equal(next.channels.astrbot.target, 'test');
  assert.equal(next.channels.openclaw.channel, 'telegram');
  assert.equal(legacyAgentPrompt(before), '原来的指令');
  assert.equal(next.prompt, undefined);
  assert.equal(next.localAgent.prompt, undefined);
  assert.equal(next.language, undefined);
  assert.equal(agentConfigSnapshot(before, 'local', '桌面角色 Prompt').prompt, '桌面角色 Prompt');
  assert.equal(legacyAgentPrompt({ mode: 'doubao', doubao: { prompt: '保留旧语音指令' } }), '保留旧语音指令');
  const oldApi = {
    mode: 'api', apiProfileId: 'selected',
    apiProfiles: [{ id: 'selected', language: { prompt: '原来的 API 指令', baseUrl: 'https://example.invalid' } }],
  };
  assert.equal(legacyAgentPrompt(oldApi), '原来的 API 指令');
  assert.equal(normalizeAgentConfig(oldApi).mode, 'off');
  const cleaned = removeLegacyAgentPrompts(oldApi);
  assert.deepEqual(cleaned.apiProfiles[0].language, { baseUrl: 'https://example.invalid' });
  assert.equal(removeLegacyAgentPrompts(cleaned), cleaned);
});

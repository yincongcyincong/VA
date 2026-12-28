import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { promisify } from 'node:util';

test('Windows DeepSeek Hunyuan V3 wrists stay aligned during idle gestures and preserve explicit custom poses',
  { skip: process.platform !== 'win32' || !process.env.VA_MODEL_ASSETS, timeout: 45_000 }, async t => {
    const { default: electron } = await import('electron');
    const profile = await mkdtemp(join(tmpdir(), 'va-windows-hunyuan-wrists-'));
    t.after(async () => {
      assert.equal(dirname(profile), tmpdir());
      await rm(profile, { recursive: true, force: true });
    });
    const root = process.env.VA_TEST_ASAR || fileURLToPath(new URL('../', import.meta.url));
    const fixture = fileURLToPath(new URL('./fixtures/windows-hunyuan-wrists.mjs', import.meta.url));
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    try {
      await promisify(execFile)(electron, [fixture, root, profile], {
        cwd: profile, env, windowsHide: true, timeout: 40_000,
      });
    } catch (error) {
      const result = await readFile(join(profile, 'result.json'), 'utf8').catch(() => '');
      throw new Error(result || error.stderr || error.message, { cause: error });
    }
  });

test('Windows dancing restores hips, knees and ankles after completing or stopping',
  { skip: process.platform !== 'win32' || !!process.env.VA_TEST_ASAR || !process.env.VA_MODEL_ASSETS, timeout: 60_000 }, async t => {
    const { default: electron } = await import('electron');
    const profile = await mkdtemp(join(tmpdir(), 'va-windows-dance-recovery-'));
    t.after(async () => {
      assert.equal(dirname(profile), tmpdir());
      await rm(profile, { recursive: true, force: true });
    });
    const root = fileURLToPath(new URL('../', import.meta.url));
    const fixture = fileURLToPath(new URL('./fixtures/windows-dance-recovery.mjs', import.meta.url));
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    try {
      await promisify(execFile)(electron, [fixture, root, profile], { cwd: profile, env, windowsHide: true, timeout: 55_000 });
    } catch (error) {
      const result = await readFile(join(profile, 'result.json'), 'utf8').catch(() => '');
      throw new Error(result || error.stderr || error.message, { cause: error });
    }
  });

test('Windows desktop supports camera, independent playback, music dance and integration settings',
  { skip: process.platform !== 'win32', timeout: 90_000 }, async t => {
    const { default: electron } = await import('electron');
    const profile = await mkdtemp(join(tmpdir(), 'va-windows-desktop-'));
    t.after(async () => {
      assert.equal(dirname(profile), tmpdir());
      await rm(profile, { recursive: true, force: true });
    });
    const root = process.env.VA_TEST_ASAR || fileURLToPath(new URL('../', import.meta.url));
    const fixture = fileURLToPath(new URL('./fixtures/windows-desktop-smoke.mjs', import.meta.url));
    const env = { ...process.env, VA_TEST_NODE: process.execPath,
      CODEX_HOME: join(profile, 'codex'), CLAUDE_CONFIG_DIR: join(profile, 'claude'),
      DSH_HOME: join(profile, 'deepseek'), VA_START_CWD: profile };
    for (const key of ['ELECTRON_RUN_AS_NODE', 'VA_CHARACTER_CONFIG', 'VA_PERFORMANCE_CONFIG',
      'VA_AGENT_CONFIG', 'VA_VOICE_CONFIG', 'AVATAR_DIR']) delete env[key];
    try {
      await promisify(execFile)(electron, [fixture, root, profile, '--va-hidden'], {
        cwd: profile, env, windowsHide: true, timeout: 80_000,
      });
    } catch (error) {
      const result = await readFile(join(profile, 'result.json'), 'utf8').catch(() => '');
      throw new Error(result || error.stderr || error.message, { cause: error });
    }
    const result = JSON.parse(await readFile(join(profile, 'result.json'), 'utf8'));
    assert.deepEqual(result, { camera: true, photoQuestion: true, isolatedAgent: true,
      selfie: true, independentPlayback: true, stopSpeaking: true, musicDance: true,
      pauseWhenHidden: true, windowsSettings: true, deepseekRole: true, captionSources: true,
      systemCaptions: true, recognitionLanguage: true, desktopConfigClients: true,
      speechDeduplication: true, referenceTranscription: true, settingsViewRestored: true });
  });

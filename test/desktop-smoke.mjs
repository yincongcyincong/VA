import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { listPackage } from '@electron/asar';

const fixture = fileURLToPath(new URL('./fixtures/desktop-smoke.mjs', import.meta.url));
const source = fileURLToPath(new URL('../', import.meta.url));
const archive = process.env.VA_TEST_ASAR && resolve(process.env.VA_TEST_ASAR);
const macVersion = process.platform === 'darwin'
  ? Number(execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).split('.')[0]) : 0;

if (process.platform === 'win32') await import('./windows-desktop-smoke.mjs');

test('the packaged model directory contains only the self-contained cover and attribution', { skip: !archive }, () => {
  const models = listPackage(archive).map(path => path.replaceAll(sep, '/'))
    .filter(path => path.startsWith('/assets/models/')).sort();
  assert.deepEqual(models, ['/assets/models/ATTRIBUTION.md', '/assets/models/VA Cover.vrm']);
});

test('the desktop renders the default cover after upgrade and keeps listening when opening a session fails',
  { skip: macVersion < 26 && 'requires a macOS 26+ desktop session', timeout: 60_000 }, async t => {
    const { default: electron } = await import('electron');
    const profile = await realpath(await mkdtemp(join(tmpdir(), 'va-desktop-smoke-')));
    const controlDir = await mkdtemp('/tmp/va-smoke-control-');
    t.after(() => Promise.all([profile, controlDir].map(path => rm(path, { recursive: true, force: true }))));
    const env = { ...process.env, VA_TEST_NODE: process.execPath, VA_TEST_CONTROL_DIR: controlDir,
      CODEX_HOME: join(profile, 'codex'), CLAUDE_CONFIG_DIR: join(profile, 'claude'),
      DSH_HOME: join(profile, 'deepseek'), VA_START_CWD: profile };
    for (const key of ['ELECTRON_RUN_AS_NODE', 'VA_CHARACTER_CONFIG', 'VA_PERFORMANCE_CONFIG',
      'VA_AGENT_CONFIG', 'VA_VOICE_CONFIG', 'AVATAR_DIR']) delete env[key];
    await promisify(execFile)(electron, [fixture, archive ?? source, profile, '--va-hidden'], {
      cwd: profile, env, timeout: 55_000,
    });
  });

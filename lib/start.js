import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, join, posix, resolve, win32 } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { ControlError, request, profileId } from './control.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const packaged = Boolean(process.versions.electron) && basename(resolve(root)) === 'app.asar';

export function resolveLaunchDirectory({
  cwd = process.cwd(), inherited = process.env.VA_START_CWD, platform = process.platform, executable,
} = {}) {
  const path = platform === 'win32' ? win32 : posix;
  const directory = path.resolve(cwd, inherited || '.');
  if (directory !== path.dirname(directory)) return directory;
  if (cwd !== path.dirname(cwd)) return cwd;
  if (!executable) return resolve(root);
  return platform === 'darwin' ? path.resolve(executable, '../../../..') : path.dirname(executable);
}

async function available(profile) {
  try {
    return await request({ type: 'status' }, profile);
  } catch (error) {
    if (error.code !== 'NOT_RUNNING') throw error;
  }
}

export async function startDesktop({ hidden = false, profile = profileId(), desktopRoot, position, language } = {}) {
  const platform = process.platform;
  if (!['darwin', 'win32'].includes(platform)) {
    throw new ControlError('UNSUPPORTED_PLATFORM', 'VA 桌面版目前支持 macOS 和 Windows。');
  }
  let status = await available(profile);
  let launchError;
  if (!status) {
    const bundle = join(root, 'dist', 'VA-' + platform + '-' + process.arch);
    const executable = desktopRoot || packaged ? process.execPath
      : platform === 'win32' ? join(bundle, 'VA.exe') : join(bundle, 'VA.app', 'Contents', 'MacOS', 'VA');
    const hasBundle = desktopRoot || packaged || await access(executable).then(() => true, () => false);
    const args = hidden ? ['--va-hidden'] : [];
    if (desktopRoot && !packaged) args.unshift(desktopRoot);
    const launchDirectory = resolveLaunchDirectory({ executable: packaged || (!desktopRoot && hasBundle) ? executable : undefined });
    const env = { ...process.env, VA_START_CWD: launchDirectory, VA_PROFILE: profileId(profile) };
    if (position) env.VA_INITIAL_POSITION = JSON.stringify(position);
    if (language) env.VA_INITIAL_LANGUAGE = language;
    delete env.ELECTRON_RUN_AS_NODE;
    const launch = { cwd: packaged ? process.cwd() : root, env, stdio: 'ignore', detached: true };
    const child = hasBundle
      ? spawn(executable, args, launch)
      : spawn(process.execPath, [require.resolve('electron/cli.js'), '.', ...args], launch);
    child.on('error', error => { launchError = error; });
    child.once('exit', code => {
      if (code) launchError = new ControlError('LAUNCH_FAILED', 'VA 无法启动。请查看启动目录下的 logs/va.log，或运行 npm start 查看输出。');
    });
    child.unref();
  }
  const deadline = Date.now() + 40_000;
  while (Date.now() < deadline && (!status || status.state === 'loading')) {
    if (launchError) throw launchError;
    await setTimeout(220);
    status = await available(profile);
  }
  if (status?.state !== 'ready') {
    throw new ControlError('NOT_READY', status?.detail || 'VA 未准备就绪。请查看启动目录下的 logs/va.log，或运行 npm start 查看输出。');
  }
  return hidden ? status : { ...status, ...await request({ type: 'show' }, profile) };
}

export async function takeSelfie(options, profile) {
  const command = { type: 'selfie', ...options };
  try {
    return await request(command, profile);
  } catch (error) {
    if (!['NOT_RUNNING', 'NOT_READY'].includes(error.code)) throw error;
    await startDesktop({ hidden: true, profile });
    return await request(command, profile);
  }
}

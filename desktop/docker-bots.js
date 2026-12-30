import { constants, rmSync, watch } from 'node:fs';
import { lstat, open, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { executeBotCommand } from '../lib/bot-bridge.js';
import { ControlError } from '../lib/control.js';

const operations = new Set(['route', 'prompt', 'present', 'input', 'status', 'say', 'perform', 'selfie', 'view', 'actions']);
const requestName = /^[a-f0-9]{32}\.request$/;
const maxRequest = 8192;

async function privateDirectory(path) {
  const info = await lstat(path);
  if (!info.isDirectory() || (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077)))) {
    throw new ControlError('UNSAFE_DIRECTORY', 'Docker 接入目录须为当前用户的私有目录。');
  }
}

async function readRequest(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || info.size > maxRequest) throw new Error('Invalid request');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.ino !== info.ino || stat.size > maxRequest) throw new Error('Invalid file');
    const buffer = Buffer.alloc(maxRequest + 1);
    const { bytesRead } = await file.read(buffer);
    if (bytesRead !== stat.size) throw new Error('Incomplete request');
    const command = JSON.parse(buffer.toString('utf8', 0, bytesRead));
    if (!operations.has(command?.op)) throw new Error('Invalid operation');
    return command;
  } finally {
    await file.close();
  }
}

// Only a platform subdirectory is shared with Docker. Never trust a platform supplied by a bot.
export async function startDockerBots(root, handle, report = () => {}) {
  const resources = [];
  let stopped = false;
  const close = () => {
    if (stopped) return;
    stopped = true;
    for (const dispose of resources) dispose();
  };

  async function listen(platform) {
    const folder = join(root, platform);
    await privateDirectory(folder);
    const active = new Set();
    const session = randomUUID();
    const marker = join(folder, '.va-session');
    async function respond(name) {
      const path = join(folder, name);
      const response = path.replace(/\.request$/, '.response');
      const temporary = join(root, '.' + randomUUID());
      let data;
      try {
        const command = await readRequest(path);
        if (stopped || command.session !== session || !Number.isSafeInteger(command.deadline)
          || command.deadline < Date.now() || command.deadline > Date.now() + 90_000) throw new Error('Expired request');
        const result = await executeBotCommand({ ...command, platform }, {
          request: handle,
          listActions: () => handle({ type: 'actions' }),
          takeSelfie: options => handle({ type: 'selfie', ...options }),
        });
        data = JSON.stringify({ ok: true, ...result });
        if (Buffer.byteLength(data) > 34 * 1024 * 1024) throw new Error('Response too large');
      } catch (error) {
        data = JSON.stringify({ ok: false, error: {
          message: error instanceof ControlError ? error.message : 'VA 容器请求无效或处理失败。',
        } });
      }
      try {
        await writeFile(temporary, data, { flag: 'wx', mode: 0o600 });
        // A timed-out client removes its request, including during a slow selfie.
        if ((await lstat(path)).isFile() && !stopped) await rename(temporary, response);
      } finally {
        await rm(temporary, { force: true });
        await rm(path, { force: true });
      }
    }

    let scanning = false;
    let rerun = false;
    async function scan() {
      if (stopped || active.size >= 4) return;
      if (scanning) {
        rerun = true;
        return;
      }
      scanning = true;
      try {
        await privateDirectory(folder);
        for (const name of await readdir(folder)) {
          if (stopped || active.size >= 4) break;
          if (!requestName.test(name) || active.has(name)) continue;
          active.add(name);
          respond(name).catch(onError).finally(() => {
            active.delete(name);
            if (active.size === 3) void scan();
          });
        }
      } catch (error) {
        onError(error);
      } finally {
        scanning = false;
        if (rerun) {
          rerun = false;
          void scan();
        }
      }
    }
    const ready = join(root, '.' + session);
    await writeFile(ready, session, { flag: 'wx', mode: 0o600 });
    try {
      await rename(ready, marker);
    } finally {
      await rm(ready, { force: true });
    }
    resources.push(() => {
      try { rmSync(marker, { force: true }); } catch (error) { report(error); }
    });
    try {
      const watcher = watch(folder, (_, name) => {
        if (!name || requestName.test(name)) void scan();
      });
      watcher.on('error', onError);
      resources.push(() => watcher.close());
    } catch (error) {
      onError(error);
    }
    // Some Docker mounts coalesce or lose file notifications.
    const timer = setInterval(scan, 1000);
    timer.unref();
    resources.push(() => clearInterval(timer));
    void scan();
  }

  function onError(error) {
    if (error.code !== 'ENOENT' && !stopped) report(error);
  }
  try {
    await privateDirectory(root);
    for (const platform of ['openclaw', 'astrbot']) await listen(platform).catch(onError);
  } catch (error) {
    onError(error);
  }
  return { close };
}

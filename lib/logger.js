import { appendFileSync, lstatSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

export function errorCode(error) {
  return typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code)
    ? error.code : 'INTERNAL_ERROR';
}

export function createLogger(launchDirectory, {
  fallbackDirectory,
  profile,
  maxBytes = 2 * 1024 * 1024,
  onError = error => console.warn('VA 无法写入 logs/va.log（' + errorCode(error) + '）。'),
} = {}) {
  let activeDirectory = launchDirectory;
  let warned = false;

  function append(root, line) {
    const directory = join(root, 'logs');
    const path = join(directory, 'va.log');
    mkdirSync(directory, { mode: 0o700, recursive: true });
    if (!lstatSync(directory).isDirectory()) throw new Error('Invalid log directory');
    const current = lstatSync(path, { throwIfNoEntry: false });
    if (current && !current.isFile()) throw new Error('Invalid log file');
    if (current?.size && current.size + Buffer.byteLength(line) > maxBytes) renameSync(path, path + '.1');
    appendFileSync(path, line, { mode: 0o600 });
  }

  function write(level, event, fields = {}) {
    try {
      const line = JSON.stringify({ time: new Date().toISOString(), level, event, pid: process.pid, profile, ...fields }) + '\n';
      try {
        append(activeDirectory, line);
      } catch (error) {
        const alternate = activeDirectory === launchDirectory ? fallbackDirectory : launchDirectory;
        if (!alternate || alternate === activeDirectory) throw error;
        append(alternate, line);
        activeDirectory = alternate;
      }
      warned = false;
    } catch (error) {
      if (!warned) {
        warned = true;
        onError(error);
      }
    }
  }

  return { write };
}

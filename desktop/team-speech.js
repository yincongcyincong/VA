import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const ticket = /^(choosing|\d+)-(\d+)-[a-f0-9-]+$/;
const remove = file => unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; });

async function liveEntries(directory) {
  const entries = await readdir(directory);
  const live = [];
  for (const entry of entries) {
    const match = ticket.exec(entry);
    if (!match) continue;
    const path = join(directory, entry);
    const info = await stat(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!info) {
      if (match[1] === 'choosing') live.push(entry);
      continue;
    }
    let stale = Date.now() - info.mtimeMs > 300000;
    try { process.kill(Number(match[2]), 0); }
    catch (error) { if (error.code === 'ESRCH') stale = true; }
    if (stale) await remove(path);
    else live.push(entry);
  }
  return live;
}

export async function speechTurn(directory, signal) {
  signal.throwIfAborted();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const suffix = '-' + process.pid + '-' + randomUUID();
  let file = join(directory, 'choosing' + suffix);
  await writeFile(file, '', { flag: 'wx', mode: 0o600 });
  const release = () => remove(file);
  try {
    const entries = (await readdir(directory)).filter(entry => ticket.test(entry));
    const next = 1 + Math.max(0, ...entries.map(entry => parseInt(entry, 10) || 0));
    const name = String(next).padStart(12, '0') + suffix;
    await rename(file, join(directory, name));
    file = join(directory, name);
    while (true) {
      const queue = await liveEntries(directory);
      signal.throwIfAborted();
      if (!queue.includes(name)) throw new Error('Speech queue ticket expired');
      if (!queue.some(other => other.startsWith('choosing-') || other < name)) return release;
      await delay(80, undefined, { signal });
    }
  } catch (error) {
    await release();
    throw error;
  }
}

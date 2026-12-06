import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import catalog from '../config/model-catalog.json' with { type: 'json' };
import { ControlError } from '../lib/control.js';

export const modelRepository = 'https://github.com/' + catalog.repository;

async function hasModelFile(path, size) {
  const file = await lstat(path).catch(() => undefined);
  return Boolean(file?.isFile() && file.size === size);
}

async function matchesDigest(path, expected) {
  const hash = createHash('sha256');
  for await (const data of createReadStream(path)) hash.update(data);
  return hash.digest('hex') === expected;
}

export function createRemoteModels(directory, { request = fetch, models = catalog.models } = {}) {
  const baseUrl = `https://raw.githubusercontent.com/${catalog.repository}/${catalog.revision}/`;
  const entries = models.map(({ id, label, size, mouthSync, sha256, file }) => ({
    id, label, size, mouthSync, format: 'VRM', builtIn: true, rigged: true, remote: true,
    path: join(directory, sha256, 'model.vrm'), sha256, file,
  }));
  const byPath = new Map(entries.map(entry => [entry.path, entry]));
  const pending = new Map();

  async function download(entry) {
    if (await hasModelFile(entry.path, entry.size) && await matchesDigest(entry.path, entry.sha256)) return;
    await mkdir(dirname(entry.path), { recursive: true });
    const staging = await mkdtemp(join(dirname(entry.path), '.download-'));
    const partial = join(staging, 'model.vrm');
    try {
      const url = baseUrl + entry.file.split('/').map(encodeURIComponent).join('/');
      const signal = AbortSignal.timeout(300_000);
      const response = await request(url, { redirect: 'error', signal });
      if (!response.ok || !response.body) throw new Error('GitHub returned HTTP ' + response.status);
      const hash = createHash('sha256');
      let size = 0;
      const verify = new Transform({
        transform(chunk, _, done) {
          size += chunk.length;
          if (size > entry.size) return done(new Error('Model is larger than expected'));
          hash.update(chunk);
          done(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(response.body), verify, createWriteStream(partial), { signal });
      if (size !== entry.size || hash.digest('hex') !== entry.sha256) {
        throw new Error('Model checksum mismatch');
      }
      await rename(partial, entry.path);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  return {
    async list() {
      return Promise.all(entries.map(async ({ sha256, file, ...entry }) =>
        ({ ...entry, downloaded: await hasModelFile(entry.path, entry.size) })));
    },
    entryForPath(path) {
      return byPath.get(path);
    },
    async ensure(path) {
      const entry = byPath.get(path);
      if (!entry) return;
      if (!pending.has(path)) {
        pending.set(path, download(entry).catch(error => {
          const failure = new ControlError('MODEL_DOWNLOAD', '无法从 GitHub 下载或校验模型，请重试。');
          failure.cause = error;
          throw failure;
        }).finally(() => pending.delete(path)));
      }
      await pending.get(path);
    },
  };
}

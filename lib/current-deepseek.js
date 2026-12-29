import { open, readdir, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import * as zlib from 'node:zlib';
import { deepSeekArchives, deepSeekHome, deepSeekSessionId } from '../desktop/deepseek-sessions.js';
import { findSessionFile, readDeepSeekFrames } from '../desktop/session-replies.js';
import { ControlError, request } from './control.js';
import { startDesktop } from './start.js';

const marker = 'VA 快速使用';
const recentTurnMs = 60 * 60 * 1000;
const headerBytes = 128 * 1024;
const tailBytes = 1024 * 1024;
const unavailable = () => new ControlError('DEEPSEEK_THREAD_UNAVAILABLE',
  '无法确认当前 DeepSeek Harness 会话。请在该会话中粘贴 README 的「快速使用」，或用 --id 指定会话 ID。');

function* transcriptEvents(bytes) {
  const decoder = new StringDecoder('utf8');
  const state = { frames: Buffer.alloc(0), pending: '', decoder };
  for (const frame of readDeepSeekFrames(state, bytes)) {
    const lines = (state.pending + decoder.write(frame)).split('\n');
    state.pending = lines.pop();
    for (const line of lines) {
      try { yield JSON.parse(line); } catch {}
    }
  }
}

async function readBytes(file, length, offset) {
  const buffer = Buffer.allocUnsafe(length);
  const { bytesRead } = await file.read(buffer, 0, length, offset);
  return buffer.subarray(0, bytesRead);
}

function activeTurn(events) {
  let id;
  let message;
  for (const event of events) {
    if (event?.type === 'turn/start' && Number.isSafeInteger(event.data?.turn)) {
      id = event.data.turn;
      message = undefined;
    } else if (event?.type === 'turn/end' && event.data?.turn === id) {
      id = undefined;
      message = undefined;
    } else if (id !== undefined && event?.type === 'user/message') {
      message = event;
    }
  }
  return { id, message };
}

function isQuickStartTurn(message, since) {
  if (!(message?.time >= since) || message.data?.role !== 'user' || !Array.isArray(message.data.content)) return false;
  const text = message.data.content.find(part => part?.type === 'text')?.text;
  return typeof text === 'string' && text.trimStart().split(/\r?\n/u, 1)[0].trim() === marker;
}

async function readSession(path, id, since) {
  const file = await open(path, 'r');
  try {
    const { size, mtimeMs } = await file.stat();
    if (since !== undefined && mtimeMs < since) return;
    const offset = Math.max(0, size - tailBytes);
    const tail = await readBytes(file, size - offset, offset);
    const turn = activeTurn(transcriptEvents(tail));
    if (since !== undefined && !isQuickStartTurn(turn.message, since)) return;
    const head = await readBytes(file, Math.min(size, headerBytes), 0);
    const header = transcriptEvents(head).next().value;
    if (header?.type !== 'session' || !deepSeekSessionId(header.id) || header.id.toLowerCase() !== id ||
        (header.delegationDepth ?? 0) !== 0 || typeof header.cwd !== 'string' || !isAbsolute(header.cwd)) return;
    const cwd = await realpath(header.cwd).catch(() => undefined);
    if (cwd && (await stat(cwd).catch(() => undefined))?.isDirectory()) {
      return { id, cwd, ...(turn.id !== undefined && { turnId: turn.id }) };
    }
  } finally {
    await file.close();
  }
}

async function directories(path) {
  const entries = await readdir(path, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  return entries.filter(entry => entry.isDirectory()).map(entry => entry.name);
}

export async function readCurrentDeepSeekSession({ id } = {}, env = process.env) {
  if (typeof zlib.zstdDecompressSync !== 'function') {
    throw new ControlError('DEEPSEEK_RUNTIME', '请用支持 Zstandard 的 Node.js 24 或更新版本运行 VA CLI。');
  }
  const archived = await deepSeekArchives(env);
  if (id !== undefined) {
    if (!deepSeekSessionId(id)) throw unavailable();
    const sessionId = id.toLowerCase();
    if (archived.has(sessionId)) throw new ControlError('AGENT_SESSION_ARCHIVED', '这条 DeepSeek Harness 会话已归档。');
    const path = await findSessionFile('deepseekharness', sessionId, env);
    const session = path && await readSession(path, sessionId);
    if (!session) throw unavailable();
    return session;
  }

  const since = Date.now() - recentTurnMs;
  const root = join(deepSeekHome(env), 'sessions');
  let match;
  for (const project of await directories(root)) {
    const folder = join(root, project);
    for (const sessionId of await directories(folder)) {
      const normalized = sessionId.toLowerCase();
      if (!deepSeekSessionId(sessionId) || archived.has(normalized)) continue;
      const path = join(folder, sessionId, 'session.v4.jsonl.zstd');
      const session = await readSession(path, normalized, since).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (!session) continue;
      if (match) throw new ControlError('DEEPSEEK_THREAD_AMBIGUOUS', '有多个 DeepSeek Harness 会话正在执行「快速使用」，请用 --id 指定当前会话。');
      match = session;
    }
  }
  if (!match) throw unavailable();
  return match;
}

export async function bindCurrentDeepSeek(parameters, profile) {
  const { id } = await readCurrentDeepSeekSession(parameters);
  const status = await request({ type: 'status' }, profile).catch(error => {
    if (error.code !== 'NOT_RUNNING') throw error;
    return startDesktop({ profile });
  });
  if (status.deepSeekCurrentBinding !== true) {
    throw new ControlError('VA_UPDATE_REQUIRED', '请升级并启动支持 DeepSeek Harness 静默绑定的新版 VA。');
  }
  return request({ type: 'configuration', operation: 'run', target: 'chat-bind-current',
    value: { provider: 'deepseekharness', id } }, profile);
}

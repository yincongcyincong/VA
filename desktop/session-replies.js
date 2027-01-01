import { eventPhase } from './agent-activity.js';
import { watch } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import * as zlib from 'node:zlib';
import { deepSeekArchives, deepSeekHome, deepSeekSessionId } from './deepseek-sessions.js';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const readSize = 128 * 1024;
const maxLine = 1024 * 1024;
const maxFrame = 8 * 1024 * 1024;
const frameMagic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

function sessionIdSupported(provider, id) {
  if (provider === 'deepseekharness') return deepSeekSessionId(id);
  return ['codex', 'claude', 'omp'].includes(provider) && uuid.test(id ?? '');
}

export const replySessionKey = (provider, id) => `${provider}:${provider === 'custom' ? id : id.toLowerCase()}`;

export function supportsSessionReplies(provider, id) {
  return sessionIdSupported(provider, id) &&
    (provider !== 'deepseekharness' || typeof zlib.zstdDecompressSync === 'function');
}

export async function findSessionFile(provider, id, env = process.env) {
  if (!sessionIdSupported(provider, id)) return;
  id = id.toLowerCase();
  const { CODEX_HOME, CLAUDE_CONFIG_DIR, OMP_CODING_AGENT_DIR, PI_CODING_AGENT_DIR } = env;
  const roots = {
    codex: join(CODEX_HOME || join(homedir(), '.codex'), 'sessions'),
    claude: join(CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects'),
    omp: join(OMP_CODING_AGENT_DIR || PI_CODING_AGENT_DIR || join(homedir(), '.omp', 'agent'), 'sessions'),
    deepseekharness: join(deepSeekHome(env), 'sessions'),
  };
  const deepseek = provider === 'deepseekharness';
  if (deepseek) {
    const projects = await readdir(roots[provider], { withFileTypes: true }).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return [];
    });
    for (const project of projects) {
      if (!project.isDirectory()) continue;
      const projectPath = join(roots[provider], project.name);
      const folders = await readdir(projectPath, { withFileTypes: true });
      const session = folders.find(folder => folder.isDirectory() && folder.name.toLowerCase() === id);
      if (!session) continue;
      const folder = join(projectPath, session.name);
      const files = await readdir(folder, { withFileTypes: true });
      const file = files.find(entry => entry.isFile() && entry.name === 'session.v4.jsonl.zstd');
      if (file) return join(folder, file.name);
    }
    return;
  }
  const matches = name => provider === 'claude'
    ? name.toLowerCase() === `${id}.jsonl` : name.toLowerCase().endsWith(`_${id}.jsonl`) ||
      name.toLowerCase().endsWith(`-${id}.jsonl`) || name.toLowerCase() === `${id}.jsonl`;

  async function search(folder, depth) {
    const entries = await readdir(folder, { withFileTypes: true }).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return [];
    });
    const file = entries.find(entry => entry.isFile() && matches(entry.name));
    if (file) return join(folder, file.name);
    if (depth > 0) {
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const found = await search(join(folder, entry.name), depth - 1);
        if (found) return found;
      }
    }
  }

  return search(roots[provider], provider === 'codex' ? 3 : 1);
}

function deepSeekReply(state, event) {
  const { turn, message, reason } = event.data ?? {};
  if (!Number.isSafeInteger(turn)) return;
  if (event.type === 'assistant/message' && message?.role === 'assistant' &&
      Array.isArray(message.content)) {
    const text = message.content.filter(part => part?.type === 'text' && typeof part.text === 'string')
      .map(part => part.text).join('\n');
    state.turnReply = { id: turn, text: message.content.some(part => part?.type === 'tool-call') ? '' : text };
  }
  if (event.type === 'turn/end' && state.turnReply?.id === turn) {
    const reply = state.turnReply;
    state.turnReply = undefined;
    if (reason?.kind === 'completed') return reply;
  }
}

export function readDeepSeekFrames(state, bytes) {
  const buffer = state.frames.length ? Buffer.concat([state.frames, bytes]) : bytes;
  const frames = [];
  let offset = 0;
  while (offset < buffer.length) {
    const start = buffer.indexOf(frameMagic, offset);
    if (start === -1) {
      offset = Math.max(offset, buffer.length - frameMagic.length + 1);
      break;
    }
    try {
      const { buffer: frame, engine } = zlib.zstdDecompressSync(buffer.subarray(start), {
        info: true, maxOutputLength: maxFrame,
      });
      if (!engine.bytesWritten) break;
      frames.push(frame);
      offset = start + engine.bytesWritten;
    } catch (error) {
      if (error.code === 'Z_BUF_ERROR' && buffer.length - start <= maxFrame) {
        offset = start;
        break;
      }
      offset = start + frameMagic.length;
      state.turnReply = undefined;
      state.pending = '';
      state.decoder = new StringDecoder('utf8');
    }
  }
  state.frames = buffer.subarray(offset);
  return frames;
}

function finishedReply(state, event) {
  const { provider } = state;
  if (provider === 'deepseekharness') return deepSeekReply(state, event);
  if (provider === 'codex') {
    const { type, turn_id, last_agent_message, error } = event.payload ?? {};
    if (event.type === 'event_msg' && type === 'task_complete' && turn_id && !error) {
      return { id: turn_id, text: last_agent_message };
    }
    return;
  }
  const message = event.message;
  const claude = provider === 'claude';
  const final = claude
    ? event.type === 'assistant' && message?.stop_reason === 'end_turn' && !event.isSidechain && !event.isApiErrorMessage
    : event.type === 'message' && message?.role === 'assistant' && message.stopReason === 'stop';
  if (!final) return;
  const id = claude ? message.id : event.id;
  const text = Array.isArray(message.content) && message.content
    .filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n');
  if (id && text) return { id, text };
}

function startsUserQuery(provider, event) {
  if (provider === 'codex') return event.type === 'event_msg' && event.payload?.type === 'user_message';
  if (provider === 'deepseekharness') return event.type === 'user/message' && event.data?.role === 'user';
  const type = provider === 'claude' ? 'user' : 'message';
  if (event.type !== type || event.message?.role !== 'user' || event.isMeta || event.isSidechain || event.isCompactSummary) return false;
  const { content } = event.message;
  return typeof content === 'string' ? Boolean(content.trim()) : Array.isArray(content) && content.some(part =>
    ['text', 'image', 'document', 'audio'].includes(part?.type));
}

function isDirectVoiceQuery(event) {
  const content = event.payload?.message ?? event.data?.content ?? event.message?.content;
  const text = Array.isArray(content) ? content.find(part => part?.type === 'text')?.text : content;
  return typeof text === 'string' && /^\[VA (?:voice|management) @[a-z0-9_\u4e00-\u9fff-]{1,24}\] /mu.test(text);
}

export function createSessionReplies({ present, prepare, onActivity, paused = () => false, onError = () => {}, env = process.env, interval = 750 }) {
  const sessions = new Map();
  const mutedTurns = new Map();
  const bindingFences = new Map();
  const tracking = state => sessions.get(state.scope) === state;

  function watchSession(state) {
    if (state.watcher || state.watchFailed) return;
    try {
      state.watcher = watch(state.path, { persistent: false }, event => {
        if (event === 'rename') {
          state.watcher?.close();
          state.watcher = undefined;
        }
        if (!tracking(state) || state.changed) return;
        state.changed = true;
        if (state.timer) {
          clearTimeout(state.timer);
          next(state, 20);
        }
      });
      state.watcher.on('error', () => {
        state.watcher?.close();
        state.watcher = undefined;
        state.watchFailed = true;
      });
    } catch { state.watchFailed = true; }
  }

  function next(state, delay = interval) {
    if (!tracking(state)) return;
    state.timer = setTimeout(() => void poll(state), delay);
    state.timer.unref();
  }

  function deliver(state) {
    while (tracking(state) && state.deliveries.length && !paused(state) && present(state.deliveries[0], state)) {
      state.deliveries.shift();
    }
  }

  function removeFences(scope, matches) {
    const remaining = (bindingFences.get(scope) ?? []).filter(fence => !matches(fence));
    if (remaining.length) bindingFences.set(scope, remaining);
    else bindingFences.delete(scope);
  }

  async function poll(state, baseline = false) {
    state.timer = undefined;
    state.changed = false;
    let file;
    try {
      if (!tracking(state) || (!baseline && !onActivity && paused(state))) return;
      if (state.provider === 'deepseekharness' && (await deepSeekArchives(env)).has(state.id)) {
        state.deliveries.length = 0;
        state.turnReply = undefined;
        return;
      }
      deliver(state);
      if (state.deliveries.length) return;
      state.path ??= await findSessionFile(state.provider, state.id, env);
      if (!state.path) return;
      file = await open(state.path, 'r');
      const { size, dev, ino } = await file.stat();
      if (!tracking(state) || (!baseline && !onActivity && paused(state))) return;
      watchSession(state);
      const identity = `${dev}:${ino}`;
      if (bindingFences.has(state.scope)) removeFences(state.scope, fence => fence.identity !== identity || fence.offset > size);
      if (baseline || (state.fileId && (state.fileId !== identity || size < state.offset))) {
        state.offset = size;
        state.pending = '';
        state.dropping = false;
        state.decoder = new StringDecoder('utf8');
        state.frames = Buffer.alloc(0);
        state.turnReply = undefined;
        state.directVoice = false;
      }
      state.fileId = identity;
      let batches = 4;
      const replies = new Map();
      let phase;
      while (state.offset < size && batches-- > 0) {
        const start = state.offset;
        const fences = bindingFences.get(state.scope) ?? [];
        const boundary = fences.find(fence => fence.offset > start)?.offset ?? size;
        const buffer = Buffer.allocUnsafe(Math.min(readSize, boundary - start, size - start));
        const { bytesRead } = await file.read(buffer, 0, buffer.length, start);
        if (!bytesRead || !tracking(state)) break;
        state.offset += bytesRead;
        const bytes = buffer.subarray(0, bytesRead);
        const chunks = state.provider === 'deepseekharness' ? readDeepSeekFrames(state, bytes) : [bytes];
        const lines = (state.pending + chunks.map(chunk => state.decoder.write(chunk)).join('')).split('\n');
        state.pending = lines.pop();
        if (state.dropping && lines.length > 0) {
          lines.shift();
          state.dropping = false;
        }
        if (state.pending.length > maxLine) {
          state.pending = '';
          state.dropping = true;
        }
        for (const line of lines) {
          let event;
          try { event = JSON.parse(line); } catch { continue; }
          if (!event) continue;
          const fenced = bindingFences.get(state.scope)?.some(fence => fence.offset <= start);
          const newQuery = startsUserQuery(state.provider, event);
          if (newQuery) state.directVoice = isDirectVoiceQuery(event);
          if (fenced && newQuery) {
            removeFences(state.scope, fence => fence.offset <= start);
          }
          const reply = finishedReply(state, event);
          if (state.directVoice) {
            if (reply) {
              replies.set(reply.id, null);
              state.directVoice = false;
            }
            continue;
          }
          if (onActivity && (!fenced || newQuery) && !mutedTurns.has(state.scope) && !state.seen.has(reply?.id)) {
            phase = eventPhase(state.provider, event, newQuery) ?? phase;
          }
          if (prepare && !fenced && state.speakReplies && !paused(state) && !mutedTurns.has(state.scope)) {
            const data = event.payload;
            if (state.provider === 'codex' && event.type === 'event_msg' && data?.type === 'agent_message' &&
                data.phase === 'final_answer' && typeof data.message === 'string') prepare(data.message);
            if (state.provider === 'deepseekharness' && event.type === 'assistant/message' &&
                state.turnReply?.text && state.turnReply.id === event.data?.turn) prepare(state.turnReply.text);
          }
          if (typeof reply?.text !== 'string' || !reply.text.trim() || state.seen.has(reply.id)) continue;
          if (fenced && !replies.has(reply.id)) {
            removeFences(state.scope, fence => fence.offset <= start);
            replies.set(reply.id, null);
            continue;
          }
          const prior = replies.get(reply.id);
          if (prior === null) continue;
          if (!prior) replies.set(reply.id, reply.text.trim());
          else if (prior !== reply.text.trim()) replies.set(reply.id, prior + '\n' + reply.text.trim());
        }
      }
      if (phase && tracking(state)) onActivity(phase, state);
      for (const [id, text] of replies) {
        if (!tracking(state)) break;
        state.seen.add(id);
        if (state.seen.size > 100) state.seen.delete(state.seen.values().next().value);
        const muted = mutedTurns.get(state.scope);
        if (muted?.delete(id)) {
          if (!muted.size) mutedTurns.delete(state.scope);
          continue;
        }
        if (text !== null) state.deliveries.push(text);
      }
      deliver(state);
    } catch (error) {
      if (error.code === 'ENOENT') state.path = undefined;
      else if (tracking(state) && state.problem !== error.code) onError(error);
      state.problem = error.code;
    } finally {
      await file?.close().catch(onError);
      next(state, state.changed ? 20 : state.path ? interval : Math.max(interval, 2500));
    }
  }

  return {
    async muteBindingTurn(provider, id, turnId) {
      const scope = replySessionKey(provider, id);
      if (turnId !== undefined) {
        const muted = mutedTurns.get(scope) ?? new Set();
        muted.add(turnId);
        if (muted.size > 100) muted.delete(muted.values().next().value);
        mutedTurns.set(scope, muted);
        return;
      }
      try {
        const path = await findSessionFile(provider, id, env);
        if (!path) return;
        const { size, dev, ino } = await stat(path);
        const identity = `${dev}:${ino}`;
        const prior = (bindingFences.get(scope) ?? []).filter(fence => fence.identity === identity && fence.offset <= size);
        if (prior.at(-1)?.offset === size) return;
        bindingFences.set(scope, [...prior.slice(-99), { identity, offset: size }]);
      } catch (error) {
        if (error.code !== 'ENOENT') onError(error);
      }
    },
    async select(targets = []) {
      const selected = new Map(targets.filter(({ provider, id }) => supportsSessionReplies(provider, id))
        .map(target => [replySessionKey(target.provider, target.id), target]));
      for (const [scope, state] of sessions) {
        if (!selected.has(scope)) {
          clearTimeout(state.timer);
          state.watcher?.close();
          sessions.delete(scope);
          mutedTurns.delete(scope);
          bindingFences.delete(scope);
        }
      }
      const baselines = [];
      for (const [scope, target] of selected) {
        const existing = sessions.get(scope);
        if (existing) {
          existing.speakReplies = target.speakReplies;
          existing.replyNarration = target.replyNarration;
          existing.ref = target.ref;
          continue;
        }
        const state = { ...target, scope, id: target.id.toLowerCase(), seen: new Set(), deliveries: [],
          offset: 0, pending: '', frames: Buffer.alloc(0), decoder: new StringDecoder('utf8') };
        sessions.set(scope, state);
        baselines.push(poll(state, true));
      }
      await Promise.all(baselines);
    },
  };
}

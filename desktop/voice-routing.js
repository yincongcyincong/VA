import { createHash, randomUUID } from 'node:crypto';
import { ControlError } from '../lib/control.js';
import { matchRole } from './wake-name.js';
import { isManagementRequest } from './management-intent.js';

export function voiceSession({ provider, sessionId, sharedSession }) {
  if (sharedSession) return sharedSession;
  const id = provider === 'custom' ? sessionId : sessionId.toLowerCase();
  return createHash('sha256').update(JSON.stringify([provider, id])).digest('hex');
}

const changed = () => new ControlError('VOICE_ROUTE', '点名的角色或会话已变更，本次未发送。');

export function addressVoice(text, peers, current, session, previous, requireName) {
  const shared = peers.filter(peer => peer.voice?.session === session);
  if (!shared.some(peer => peer.id === current)) throw new ControlError('AGENT_SESSION_CHANGED', '本地 Agent 会话已变更，请重新开启语音输入。');
  const match = matchRole(text, peers);
  const peer = match?.peer ?? (previous && shared.find(p => p.id === previous.id && p.name === previous.name));
  if (!match && previous && !peer) throw changed();
  if (match && !shared.includes(peer)) {
    if (peer.voice?.mic) return { ignore: true };
    throw new ControlError('VOICE_ROUTE', '点名的角色没有绑定同一个会话，本次未发送。');
  }
  if (!peer && requireName) return { ignore: true };
  const inputs = shared.filter(p => p.voice.mic && (peer || !p.voice.requireName));
  const owner = peer?.voice.mic ? peer : inputs[0];
  if (owner?.id !== current && match?.command !== '') return { ignore: true };
  const recipient = peer ?? owner;
  return {
    text: shared.length === 1 && !requireName && !previous ? text : match?.command ?? text,
    address: { ...(recipient.voice.owner && { owner: recipient.voice.owner }), id: recipient.id, name: recipient.name, session, shared: shared.length > 1, named: Boolean(match || previous) },
  };
}

export function voiceMessage(profile, name, message, language) {
  const instruction = language === 'en'
    ? 'Reply only as ' + name + ' unless the user explicitly invites multiple avatars. Use va --profile ' + profile + ' for this avatar’s actions. Do not repeat this header.'
    : '本轮由「' + name + '」回答。除非用户明确要求多角色互动，否则其他角色保持安静。控制该角色时使用 va --profile ' + profile + '。不要复述本行。';
  return '[VA voice @' + profile + '] ' + instruction + '\n' + message;
}

export function managementMessage(profile, subject, message, language) {
  const instruction = language === 'en'
    ? 'Host task. Use VA tools or CLI and verify results. No roleplay. Current speaker: '
    : '主会话管理请求。请用 VA 工具或命令执行并核实结果，不要编写角色台词。当前对话角色为 ';
  return '[VA management @' + profile + '] ' + instruction + subject + '\n' + message;
}

export function createVoiceRouter({ profile, getName, getTarget, state, list, request, send, isGroupRequest }) {
  const turns = new Map();
  async function peer() {
    const target = await getTarget().catch(() => undefined);
    const input = state();
    return { session: target && voiceSession(target), mic: !!input?.enabled, requireName: !!input?.wakeName };
  }

  async function receive({ address, text, turn }) {
    if ((address?.owner ?? address?.id) !== profile || typeof text !== 'string' || !text.trim() || text.length > 2000 ||
        typeof turn !== 'string' || !/^[a-f0-9-]{36}$/.test(turn) || turns.has(turn)) throw changed();
    const controller = new AbortController();
    turns.set(turn, controller);
    try {
      const target = await getTarget();
      if ((!address.owner && getName() !== address.name) || voiceSession(target) !== address.session) throw changed();
      const result = await send(text, target, controller.signal, true, address.named, address.speak, address.owner || address.management ? address : undefined);
      return { delivered: true, ...result };
    } finally {
      turns.delete(turn);
    }
  }

  return {
    peer, receive,
    cancel(turn) { turns.get(turn)?.abort(); return {}; },
    async resolve(text, target, previous, requireName, followUp) {
      const peers = (await list()).filter(p => p.running);
      const session = voiceSession(target);
      const route = addressVoice(text, peers, profile, session, previous, requireName);
      if (!route.address) return route;
      const shared = peers.filter(p => p.voice?.session === session);
      const peer = !route.address.named && !requireName && followUp?.session === session &&
        shared.find(p => p.id === followUp.id && p.name === followUp.name && p.voice.owner === followUp.owner);
      if (isManagementRequest(route.text, shared) || (route.text !== text && isManagementRequest(text, shared))) {
        const current = shared.find(p => p.id === profile);
        const hostId = route.address.owner ?? current.voice.owner ?? profile;
        const host = shared.find(p => p.id === hostId);
        if (!host || host.voice.owner) throw changed();
        return {
          text,
          address: { id: host.id, name: host.name, session, shared: true, named: false,
            management: true, subject: peer?.id ?? route.address.id },
        };
      }
      if (!peer || isGroupRequest?.(text, shared)) return route;
      return { text, address: followUp };
    },
    async forward(text, target, signal, address) {
      if (signal.aborted) return;
      if (!address || address.id === profile) return send(text, target, signal, address?.shared, address?.named,
        address?.speak, address?.management ? address : undefined);
      const destination = address.owner ?? address.id;
      if (destination === profile) return send(text, target, signal, true, true, address.speak, address);
      const turn = randomUUID();
      const cancel = () => void request({ type: 'voice-cancel', turn }, destination).catch(() => {});
      signal.addEventListener('abort', cancel, { once: true });
      try {
        return await request({ type: 'voice-turn', turn, address, text }, destination);
      } catch (error) {
        if (error.code === 'NOT_RUNNING' || error.code === 'AGENT_SESSION_CHANGED') throw changed();
        throw error;
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    },
  };
}

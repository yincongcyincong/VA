import { displayDialogue } from './speech.js';

const firstSentence = /^[\s\S]*?(?:[。！？!?；;]|\.(?=\s|$)|\n)/u;

export function replySummary(text, limit = 80) {
  const plain = displayDialogue(String(text ?? '').replace(/^(\s*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\2[^\n]*$/gmu, ''));
  const first = (firstSentence.exec(plain)?.[0] ?? plain).trim();
  const chars = [...first];
  return chars.length > limit ? chars.slice(0, limit).join('').trimEnd() + '…' : first;
}

const defaults = { quietInMeetings: true, quietWhileFocused: true, announceWaiting: true };

export function createAnnouncer({ presence, label, format, deliver, options = () => defaults, canQueue = () => true, onError = () => {},
  timeout = setTimeout, cancel = clearTimeout }) {
  let pending = [];
  let timer;
  const waiting = new Set();
  const inFlight = new Set();
  let generation = 0;

  function schedule() {
    if (timer) return;
    timer = timeout(() => flush().catch(onError), 0);
    timer.unref?.();
  }

  async function flush() {
    timer = undefined;
    const items = pending;
    pending = [];
    if (!items.length) return;
    const started = generation;
    const removedScopes = new Set();
    inFlight.add(removedScopes);
    const settings = { ...defaults, ...options() };
    const sensed = await Promise.resolve().then(presence).catch(() => ({})).finally(() => inFlight.delete(removedScopes));
    if (started !== generation) return;
    const meeting = settings.quietInMeetings && Boolean(sensed.meeting);
    const focused = settings.quietWhileFocused && Boolean(sensed.focused);
    for (const item of items) {
      if (removedScopes.has(item.scope)) continue;
      const { action, expression, dance } = item.effect ?? {};
      if (meeting || (focused && !item.urgent)) {
        deliver({ speech: item.full ?? item.line, readAloud: false,
          effect: { action: meeting ? undefined : 'nod', expression: meeting ? undefined : expression, scope: item.scope } });
      } else {
        deliver({ speech: item.line, readAloud: true, effect: { action, expression, dance, scope: item.scope } });
      }
    }
  }

  function remove(scopes) {
    const removed = new Set(scopes);
    for (const batch of inFlight) for (const scope of removed) batch.add(scope);
    pending = pending.filter(item => !removed.has(item.scope));
    for (const scope of removed) waiting.delete(scope);
    if (!pending.length && timer) {
      cancel(timer);
      timer = undefined;
    }
  }

  return {
    hasPending: () => pending.length > 0 || inFlight.size > 0,
    reply(effect, { provider, scope, replyNarration }) {
      if (!canQueue()) return false;
      const line = replyNarration === 'full' ? effect.speech : format.reply(label(provider), replySummary(effect.speech));
      pending.push({ urgent: false, scope, effect, full: effect.speech, line });
      schedule();
      return true;
    },
    activity(phase, { provider, scope, speakReplies }) {
      if (phase !== 'waiting') {
        waiting.delete(scope);
        return;
      }
      if (waiting.has(scope) || speakReplies !== true || options().announceWaiting === false) return;
      waiting.add(scope);
      pending.push({ urgent: true, scope, line: format.waiting(label(provider)) });
      schedule();
    },
    remove,
    clear() {
      generation++;
      remove([...waiting, ...pending.map(item => item.scope)]);
    },
  };
}

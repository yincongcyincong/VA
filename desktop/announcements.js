import { displayDialogue } from './speech.js';

const firstSentence = /^[\s\S]*?(?:[。！？!?；;]|\.(?=\s|$)|\n)/u;

export function replySummary(text, limit = 80) {
  const plain = displayDialogue(String(text ?? '').replace(/^(\s*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\2[^\n]*$/gmu, ''));
  const first = (firstSentence.exec(plain)?.[0] ?? plain).trim();
  const chars = [...first];
  return chars.length > limit ? chars.slice(0, limit).join('').trimEnd() + '…' : first;
}

const defaults = { quietInMeetings: true, quietWhileFocused: true, announceWaiting: true, mergeAnnouncements: true };

export function createAnnouncer({ presence, label, format, deliver, options = () => defaults, canQueue = () => true, onError = () => {}, delay = 3000,
  timeout = setTimeout, cancel = clearTimeout }) {
  let pending = [];
  let timer;
  const waiting = new Set();
  const inFlight = new Set();
  let generation = 0;

  function schedule() {
    if (timer) return;
    timer = timeout(() => flush().catch(onError), options().mergeAnnouncements === false ? 0 : delay);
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
    const kept = items.filter(item => !removedScopes.has(item.scope));
    const spoken = meeting ? [] : focused ? kept.filter(item => item.urgent) : kept;
    const quiet = kept.filter(item => !spoken.includes(item));
    const whole = spoken.filter(item => item.whole || !settings.mergeAnnouncements);
    const merged = spoken.filter(item => !whole.includes(item));
    for (const item of whole) {
      const { action, expression, dance } = item.effect ?? {};
      deliver({ speech: item.line, readAloud: true, effect: { action, expression, dance, scope: item.scope } });
    }
    if (merged.length) {
      const single = merged.length === 1 && !merged[0].urgent ? merged[0] : undefined;
      const { action, expression, dance } = single?.effect ?? {};
      deliver({ speech: merged.map(item => item.line).join(' '), readAloud: true,
        effect: { action, expression, dance, scope: merged.length === 1 ? merged[0].scope : undefined } });
    }
    const silent = (group, single) => deliver({ readAloud: false,
      speech: single ? single.full ?? single.line : group.map(item => item.line).join(' '),
      effect: { action: meeting ? undefined : 'nod', expression: meeting ? undefined : single?.effect?.expression, scope: single?.scope } });
    if (!settings.mergeAnnouncements || quiet.length === 1) for (const item of quiet) silent([item], item);
    else if (quiet.length) silent(quiet);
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
      pending.push({ urgent: false, whole: replyNarration === 'full', scope, effect, full: effect.speech, line });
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

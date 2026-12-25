import { displayDialogue } from './speech.js';

const firstSentence = /^[\s\S]*?(?:[。！？!?；;]|\.(?=\s|$)|\n)/u;

export function replySummary(text, limit = 80) {
  const plain = displayDialogue(String(text ?? '').replace(/^(\s*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\2[^\n]*$/gmu, ''));
  const first = (firstSentence.exec(plain)?.[0] ?? plain).trim();
  const chars = [...first];
  return chars.length > limit ? chars.slice(0, limit).join('').trimEnd() + '…' : first;
}

export function createAnnouncer({ userActive, label, format, deliver, canQueue = () => true, delay = 3000,
  timeout = setTimeout, cancel = clearTimeout }) {
  let pending = [];
  let timer;
  const waiting = new Set();

  function schedule() {
    if (timer) return;
    timer = timeout(flush, delay);
    timer.unref?.();
  }

  function flush() {
    timer = undefined;
    const items = pending;
    pending = [];
    if (!items.length) return;
    const active = userActive();
    const spoken = active ? items.filter(item => item.urgent) : items;
    const quiet = active ? items.filter(item => !item.urgent) : [];
    if (spoken.length) {
      const single = spoken.length === 1 && !spoken[0].urgent ? spoken[0] : undefined;
      const { action, expression, dance } = single?.effect ?? {};
      deliver({ speech: spoken.map(item => item.line).join(' '), readAloud: true,
        effect: { action, expression, dance, scope: spoken.length === 1 ? spoken[0].scope : undefined } });
    }
    if (quiet.length) {
      const single = quiet.length === 1 ? quiet[0] : undefined;
      deliver({ speech: single ? single.full : quiet.map(item => item.line).join(' '), readAloud: false,
        effect: { action: 'nod', expression: single?.effect.expression, scope: single?.scope } });
    }
  }

  function remove(scopes) {
    const removed = new Set(scopes);
    pending = pending.filter(item => !removed.has(item.scope));
    for (const scope of removed) waiting.delete(scope);
    if (!pending.length && timer) {
      cancel(timer);
      timer = undefined;
    }
  }

  return {
    reply(effect, { provider, scope }) {
      if (!canQueue()) return false;
      pending.push({ urgent: false, scope, effect, full: effect.speech,
        line: format.reply(label(provider), replySummary(effect.speech)) });
      schedule();
      return true;
    },
    activity(phase, { provider, scope, speakReplies }) {
      if (phase !== 'waiting') {
        waiting.delete(scope);
        return;
      }
      if (waiting.has(scope) || speakReplies !== true) return;
      waiting.add(scope);
      pending.push({ urgent: true, scope, line: format.waiting(label(provider)) });
      schedule();
    },
    remove,
    clear: () => remove([...waiting, ...pending.map(item => item.scope)]),
  };
}

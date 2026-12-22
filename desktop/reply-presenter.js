import { displayDialogue, splitReplySpeech } from './speech.js';

const danceFailures = ['MODEL_ACTION', 'BUSY'];

export function createReplyPresenter({ parseReply, queueDance, queueSpeech, queueLines, speechCapacity }) {
  return function showReply(text, source, readAloud, effect) {
    const selection = effect ?? parseReply(text);
    const original = selection.speech ?? text;
    const speech = readAloud ? displayDialogue(original) : original;
    if (readAloud && !speech) {
      if (!selection.action && !selection.expression && !selection.dance) return true;
      readAloud = false;
    }
    if (selection.dance) {
      const lines = speech ? splitReplySpeech(speech) : [];
      if (lines.length && !speechCapacity()) return false;
      try {
        queueDance(selection.dance, { expression: selection.expression, source, scope: selection.scope });
      } catch (error) {
        if (!danceFailures.includes(error?.code)) throw error;
        return queueSpeech(speech, source, readAloud, { ...selection, dance: undefined });
      }
      if (lines.length) queueLines(lines, source, readAloud, selection.scope, ...(selection.trace ? [selection.trace] : []));
      return true;
    }
    return queueSpeech(speech, source, readAloud, selection);
  };
}

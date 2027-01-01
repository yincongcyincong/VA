import { pinyin } from 'pinyin-pro';
import { matchSyllables } from './wake-name.js';

export const speechWords = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function sounds(words) {
  if (!/\p{Script=Han}/u.test(words)) return [...words];
  // Recognizers often spell the same interjection 哟 / 呦, even in partials.
  return pinyin(words.replace(/[呦唷]/gu, '哟'), { type: 'array', toneType: 'num', nonZh: 'spaced' });
}

function matchesFragment(heard, spoken, tolerance) {
  if (heard.length > spoken.length + tolerance) return false;
  const row = new Uint16Array(heard.length + 1);
  for (let i = 1; i < row.length; i++) row[i] = i;
  for (const sound of spoken) {
    let diagonal = 0;
    for (let i = 1; i < row.length; i++) {
      const above = row[i];
      row[i] = sound === heard[i - 1] ? diagonal : 1 + Math.min(diagonal, above, row[i - 1]);
      diagonal = above;
    }
    if (row[heard.length] <= tolerance) return true;
  }
  return false;
}

function matchesPeerPart(heard, spoken, limit) {
  let differences = 0;
  for (const [i, sound] of heard.entries()) {
    const expected = spoken[i];
    if (sound === expected) continue;
    if (++differences > limit || sound.length !== expected.length) return false;
    // Ignore tone only for a one-letter pinyin substitution (e.g. xiao3 / qiao2).
    if (!/\d$/u.test(expected) || !/\d$/u.test(sound)) return false;
    if ([...sound.slice(0, -1)].filter((letter, k) => letter !== expected[k]).length > 1) return false;
  }
  return true;
}

// At a speaker change ASR can distort both the previous ending and the new
// name. Anchor the next line on two exact syllables and allow no insertions.
function matchesPeerHandoff(heard, lines) {
  for (let i = 1; i < lines.length; i++) {
    const previous = lines[i - 1], next = lines[i];
    if (previous.source !== 'peer' || next.source !== 'peer') continue;
    const left = previous.sounds, right = next.sounds;
    const start = Math.max(6, heard.length - right.length);
    const end = Math.min(left.length, heard.length - 4);
    for (let split = start; split <= end; split++) {
      if (heard[split] !== right[0] || heard[split + 1] !== right[1]) continue;
      if (matchesPeerPart(heard.slice(0, split), left.slice(-split), 1) &&
          matchesPeerPart(heard.slice(split), right, 2)) return true;
    }
  }
  return false;
}

export function createSpeechEcho(tail) {
  let lines = [];
  function prune() {
    const now = Date.now();
    lines = lines.filter(line => line.until > now);
  }
  function update(source, text) {
    prune();
    const previous = lines.find(line => line.source === source && line.until === Infinity);
    if (previous) previous.until = Date.now() + tail;
    if (!text) return;
    const words = speechWords(text);
    if (words) lines.push({ source, words, until: Infinity });
    if (lines.length > 12) lines.shift();
  }
  function matches(words, exactOnly = false) {
    prune();
    if (!words || !lines.length) return false;
    const spoken = lines.map(line => line.words).join('');
    if (spoken.includes(words)) return true;
    if (exactOnly || words.length < 2 || words.length > spoken.length + 4) return false;
    const heard = sounds(words);
    const tolerance = Math.min(4, Math.floor(heard.length / 6));
    if (!tolerance && !/\p{Script=Han}/u.test(words)) return false;
    const syllables = lines.flatMap(line => line.sounds ??= sounds(line.words));
    // Require two matching syllables around a single near sound. Never stack
    // this allowance with the edit distance used for longer transcripts.
    if (!tolerance && heard.length >= 3 && /^\p{Script=Han}+$/u.test(words)) {
      for (let i = 0; i <= syllables.length - heard.length; i++) {
        if (matchSyllables(heard, syllables, i)) return true;
      }
      return false;
    }
    if (matchesFragment(heard, syllables, tolerance)) return true;
    return tolerance === 2 && /^\p{Script=Han}+$/u.test(words) && matchesPeerHandoff(heard, lines);
  }
  return { update, matches };
}

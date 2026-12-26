import { pinyin } from 'pinyin-pro';

const separator = /[\s\p{P}\p{S}]/u;
const letter = /[\p{Script=Latin}\p{N}]/u;
const chineseName = /^\p{Script=Han}{2,}$/u;

function sameSpokenName(prefix, name) {
  if (!chineseName.test(name) || !chineseName.test(prefix)) return false;
  const expected = [...name];
  const heard = [...prefix];
  if (expected.length !== heard.length || heard.filter((char, i) => char !== expected[i]).length !== 1) return false;
  return pinyin(prefix) === pinyin(name);
}

export function matchWakeName(text, name) {
  const words = name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (!words) return;
  const input = text.normalize('NFKC').trim();
  const greeting = /^(?:你好|嘿|嗨|(?:hey|hi|hello)\b)[\s\p{P}]*/iu;
  for (const start of new Set([input, input.replace(greeting, '')])) {
    let offset = 0;
    let prefix = '';
    for (const char of start) {
      offset += char.length;
      if (separator.test(char)) continue;
      prefix += char.toLowerCase();
      if (prefix.length < words.length) continue;
      if (prefix !== words && !sameSpokenName(prefix, words)) break;
      if (letter.test(char) && letter.test(start[offset] ?? '')) break;
      return start.slice(offset).replace(/^[\s\p{P}]+/u, '').trim();
    }
  }
}

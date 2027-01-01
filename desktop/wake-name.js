import { ControlError } from '../lib/control.js';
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
  return prefixMatch(text, name, sameSpokenName)?.command;
}

function prefixMatch(text, name, similar) {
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
      const exact = prefix === words;
      if (!exact && !similar(prefix, words)) break;
      if (letter.test(char) && letter.test(start[offset] ?? '')) break;
      return { exact, command: start.slice(offset).replace(/^[\s\p{P}]+/u, '').trim() };
    }
  }
}

function spokenVariant(prefix, name) {
  if (!chineseName.test(prefix) || !chineseName.test(name)) return false;
  const syllables = value => pinyin(value, { type: 'array', toneType: 'num' });
  const expected = syllables(name);
  const heard = syllables(prefix);
  return heard.length === expected.length && matchSyllables(heard, expected);
}

// Keep tones and allow one common Mandarin initial or nasal-final confusion.
export function matchSyllables(heard, expected, start = 0) {
  const sound = word => word.replace(/^([zcs])h/u, '$1').replace(/([aei]n)g(?=\d$)/u, '$1');
  let differences = 0;
  for (const [i, word] of heard.entries()) {
    const other = expected[start + i];
    if (word === other) continue;
    if (!other || ++differences > 1 || sound(word) !== sound(other)) return false;
  }
  return true;
}

function roleNames(name) {
  const title = /^([\p{Script=Han}]{2,})(警员|警长|队长|老师|同学|医生|先生|小姐|哥哥|姐姐)$/u.exec(name);
  if (title) return [name, title[1], title[2]];
  if (/^[\p{Script=Han}]{3}$/u.test(name)) return [name, [...name].slice(1).join('')];
  return [name];
}

const invitation = /^(?:我想听|(?:你|请你|麻烦你|你帮我|帮我|我想|我希望|能不能|能否|可以|能|可不可以)?\s*(?:请让|麻烦让|请问|麻烦|让|请|叫|换成|换|由|交给)|(?:ask|please)\b)[，,\s]*/iu;

export function matchRole(text, members) {
  const input = text.trim().replace(/^(?:嗯|呃|那个)[，,\s]+/u, '');
  const request = input.match(invitation)?.[0];
  const start = request ? input.slice(request.length) : input;
  const matches = [];
  for (const peer of members) {
    if (!peer.name) continue;
    for (const name of roleNames(peer.name)) {
      const match = prefixMatch(start, name, spokenVariant);
      if (!match) continue;
      const score = name.length * 4 + Number(match.exact) * 2 + Number(name === peer.name);
      matches.push({ peer, command: match.command, score, requested: Boolean(request) });
    }
  }
  matches.sort((a, b) => b.score - a.score);
  const best = matches[0];
  if (!best || best.command.startsWith('的')) return;
  if (matches.some(m => m.score === best.score && m.peer !== best.peer))
    throw new ControlError('VOICE_ROUTE', '有多个角色名字相同或读音相近，请先区分角色名。');
  return best;
}

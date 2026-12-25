const separator = /[\s\p{P}\p{S}]/u;
const letter = /[\p{Script=Latin}\p{N}]/u;

export function matchWakeName(text, name) {
  const words = name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (!words) return;
  const input = text.normalize('NFKC').trim();
  for (const start of [input, input.replace(/^(?:你好|嘿|嗨|(?:hey|hi|hello)\b)[\s\p{P}]*/iu, '')]) {
    let offset = 0;
    let prefix = '';
    for (const char of start) {
      offset += char.length;
      if (separator.test(char)) continue;
      prefix += char.toLowerCase();
      if (!words.startsWith(prefix)) break;
      if (prefix !== words) continue;
      if (letter.test(char) && letter.test(start[offset] ?? '')) break;
      return start.slice(offset).replace(/^[\s\p{P}]+/u, '').trim();
    }
  }
}

import { translate } from './i18n.js';

export function responseLanguage(language) {
  return translate(language, '本轮默认用简体中文回复。只有用户明确要求其他语言时才切换。以这条最新要求为准。');
}

export function promptWithMessage(prompt, message, language) {
  return [prompt, translate(language, '用户消息：') + '\n' + message].join('\n\n');
}

import { english } from './messages-en.js';

export function translate(language, source, ...values) {
  const message = language === 'en' && Object.hasOwn(english, source) ? english[source] : source;
  return values.length ? message.replace(/\{(\d+)\}/g, (token, index) => values[index] ?? token) : message;
}

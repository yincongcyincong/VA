import { defaultLanguage, languages } from './preferences.js';
import { translate } from './i18n.js';

let language = defaultLanguage;
const bindings = new WeakMap();
const attributes = ['aria-label', 'title', 'placeholder', 'alt'];

export const t = (source, ...values) => translate(language, source, ...values);
export const currentLanguage = () => language;

function bind(node, key, render) {
  if (!bindings.has(node)) bindings.set(node, new Map());
  bindings.get(node).set(key, render);
  render();
}

export function setText(node, source, ...values) {
  bind(node, 'text', () => {
    node.textContent = typeof source === 'function' ? source() : t(source, ...values);
  });
}

export function setAttribute(node, name, source) {
  bind(node, name, () => node.setAttribute(name, t(source)));
}

function forEachNode(callback) {
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) callback(walker.currentNode);
}

// Remember the shipped text before UI code adds model names, transcripts and other user data.
export function registerStaticText() {
  forEachNode(node => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.parentElement.closest('script, style, [lang]') !== document.documentElement) return;
      const original = node.textContent;
      const source = original.trim();
      if (translate('en', source) !== source) {
        bind(node, 'text', () => { node.textContent = original.replace(source, () => t(source)); });
      }
    } else {
      for (const name of attributes) {
        const source = node.getAttribute(name);
        if (source && translate('en', source) !== source) setAttribute(node, name, source);
      }
    }
  });
}

export function setLanguage(next) {
  if (!languages.includes(next) || language === next) return;
  language = next;
  document.documentElement.lang = next;
  forEachNode(node => {
    for (const render of bindings.get(node)?.values() ?? []) render();
  });
}

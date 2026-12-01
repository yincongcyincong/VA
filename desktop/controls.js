import { registerStaticText, setLanguage } from './ui-language.js';

registerStaticText();
window.va.onLanguage(setLanguage);
void window.va.language().then(setLanguage).catch(console.error);

document.getElementById('settings').addEventListener('click', () => window.va.openSettings());
document.getElementById('stop-speaking').addEventListener('click', () => window.va.stopSpeaking());

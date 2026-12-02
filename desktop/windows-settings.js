import { currentLanguage, setText, t } from './ui-language.js';

let form;

const localText = (node, zh, en) => setText(node, () => currentLanguage() === 'en' ? en : zh);
const languageName = language => new Intl.DisplayNames([currentLanguage()], { type: 'language' }).of(language);

export function prepareWindowsRecognition(config) {
  const form = document.getElementById('speech-recognition-form');
  form.classList.add('windows-recognition');
  const languages = ['zh-CN', 'en-US', 'ja-JP', 'ko-KR', 'fr-FR', 'de-DE', 'es-ES'];
  if (!form.elements.language) {
    const label = document.createElement('label');
    const title = document.createTextNode(''); localText(title, '识别语言', 'Recognition language');
    const select = document.createElement('select'); select.name = 'language';
    const automatic = new Option('', ''); localText(automatic, '自动／系统默认', 'Automatic / system default');
    select.append(automatic);
    for (const language of languages) {
      const option = new Option('', language); setText(option, () => languageName(language)); select.append(option);
    }
    form.elements.engine.addEventListener('change', () => {
      const senseVoice = form.elements.engine.value === 'sensevoice';
      for (const option of select.options) option.disabled = senseVoice && !!option.value && !languages.slice(0, 4).includes(option.value);
      if (select.selectedOptions[0]?.disabled) select.value = '';
    });
    label.append(title, select); form.insertBefore(label, document.getElementById('speech-recognition-paths'));
  }
  form.elements.language.value = config.language ?? '';
  for (const option of form.elements.language.options)
    option.disabled = config.engine === 'sensevoice' && !!option.value && !languages.slice(0, 4).includes(option.value);
}

export function prepareWindowsSystemCaptions(initial) {
  const element = name => document.getElementById('system-captions-' + name);
  const panel = element('panel'); panel.hidden = false;
  localText(panel.querySelector('h2 + p'),
    '开启后允许转写默认扬声器的全部播放声音；使用「语音识别」中的本机引擎，不保存录音。Windows 暂不支持本机翻译。',
    'Enabling this allows transcription of all default-speaker audio using the local recognition engine. Audio is not saved. Local translation is unavailable on Windows.');
  element('target').closest('label').hidden = true;
  element('privacy').hidden = true;
  const source = element('language');
  for (const language of initial.languages) {
    const option = new Option('', language); setText(option, () => languageName(language)); source.append(option);
  }
  source.value = initial.language ?? initial.languages[0];
  const toggle = element('enabled');
  let state = initial, pending = false;
  function render(next) {
    state = { ...state, ...next };
    const running = state.phase !== 'idle';
    if (running) source.value = state.language;
    toggle.checked = running;
    toggle.disabled = pending || !initial.supported;
    source.disabled = pending || running;
    setText(element('status'), state.message || '');
    element('text').textContent = state.text || '';
    element('text').hidden = !state.text;
  }
  toggle.addEventListener('change', async () => {
    const enabled = toggle.checked;
    pending = true; render(state);
    let failure;
    try { render(await window.va.systemCaptions({ enabled, language: source.value, translateTo: '' })); }
    catch (error) { failure = error.message; }
    finally { pending = false; render(state); if (failure) setText(element('status'), failure); }
  });
  window.va.onSystemCaptions(render);
  render(initial);
}

export function prepareWindowsSettings() {
  const legacy = document.getElementById('character')?.closest('.card');
  if (legacy) {
    setText(legacy.querySelector('h2'), '动作与朗读');
    setText(legacy.querySelector('p'), '动作静默播放，回复单独朗读，两者可以同时进行。控制条的「停止朗读」保留正在播放的动作。');
    document.getElementById('character').hidden = true;
  }
}

export function renderWindowsMusic(config) {
  if (!form) {
    form = document.createElement('form');
    form.id = 'windows-music-form';
    form.className = 'card';
    const title = document.createElement('h2'); setText(title, '音乐检测模型');
    const detail = document.createElement('p');
    setText(detail, '使用本机 Zipformer 音频分类模型。开启「检测音乐并自动跳舞」即允许分析系统播放声音，不保存录音。角色隐藏时暂停。');
    form.append(title, detail);
    for (const [name, text] of [['python', 'Python 路径'], ['modelDirectory', '模型目录']]) {
      const label = document.createElement('label');
      const caption = document.createTextNode('');
      setText(caption, text);
      const input = document.createElement('input'); input.type = 'text'; input.name = name; input.required = true;
      label.append(caption, input); form.append(label);
    }
    const save = document.createElement('button'); save.type = 'submit'; setText(save, '保存音乐模型设置');
    const check = document.createElement('button'); check.type = 'button'; setText(check, '检查模型');
    const feedback = document.createElement('p'); feedback.id = 'windows-music-status'; feedback.setAttribute('role', 'status');
    const probe = async () => {
      check.disabled = true;
      try {
        const result = await window.va.musicDetectionStatus();
        setText(feedback, () => t(result.message) + (result.ready ? '' : '\n' + t('安装命令（在 VA 仓库根目录运行）：{0}', result.setup.command)));
      } catch (error) { setText(feedback, error.message); }
      finally { check.disabled = false; }
    };
    form.addEventListener('submit', async event => {
      event.preventDefault(); save.disabled = true;
      try {
        const musicDetection = Object.fromEntries(['python', 'modelDirectory'].map(key => [key, form.elements[key].value]));
        await window.va.voiceConfig({ musicDetection });
        await probe();
      } catch (error) { setText(feedback, error.message); }
      finally { save.disabled = false; }
    });
    check.addEventListener('click', probe);
    form.append(save, check, feedback);
    document.getElementById('panel-senses').append(form);
  }
  for (const [key, value] of Object.entries(config)) {
    const input = form.elements[key];
    if (input && document.activeElement !== input) input.value = value;
  }
}

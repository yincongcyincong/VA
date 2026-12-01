import { setText, t } from './ui-language.js';

let form;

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

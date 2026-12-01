import { spawn } from 'node:child_process';
import { ControlError } from '../lib/control.js';
import { createDoubaoCaptions } from './doubao-captions.js';
import { windowsRecognition } from './windows-recognition.js';

export const windowsCaptionLanguages = ['zh-CN', 'en-US', 'ja-JP', 'ko-KR', 'fr-FR', 'de-DE', 'es-ES'];
export const senseVoiceLanguages = { 'zh-CN': 'zh', 'en-US': 'en', 'ja-JP': 'ja', 'ko-KR': 'ko' };

// System captions use the selected local recognizer and never route transcripts
// into a conversation, action classifier, or translation service.
export function createWindowsSystemCaptions(options) {
  let recognition;
  const controller = createDoubaoCaptions({
    ...options, systemAudio: true,
    launch(binary, flags) {
      const language = flags[flags.indexOf('--language') + 1];
      const args = ['--system-output', '--language', language];
      return (options.launch ?? spawn)(recognition.engine === 'sensevoice' ? recognition.python : binary,
        recognition.engine === 'sensevoice'
          ? ['-I', '-u', '-X', 'utf8', options.senseVoiceScript, recognition.modelDirectory, '--capture', binary, ...args]
          : args,
        { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    },
  });
  return { ...controller, start({ language, translateTo = '', recognition: settings }) {
    if (translateTo) throw new ControlError('CAPTION_TRANSLATION_UNSUPPORTED', 'Windows 系统字幕暂不支持本机翻译，请关闭翻译。');
    if (!windowsCaptionLanguages.includes(language)) throw new ControlError('INVALID_REQUEST', '请选择有效的字幕识别语言。');
    recognition = windowsRecognition(settings);
    if (recognition.engine === 'sensevoice' && !senseVoiceLanguages[language]) {
      throw new ControlError('ASR_LANGUAGE', 'SenseVoice 支持中文、英文、日文和韩文；其他语言请选择已安装对应语言组件的 Windows 系统识别。');
    }
    return controller.start({ language, translateTo: '' });
  } };
}

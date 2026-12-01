import { spawn } from 'node:child_process';
import { ControlError } from '../lib/control.js';
import { actions as builtInActions, danceActions } from './actions.js';
import { createDoubaoCaptions } from './doubao-captions.js';
import { windowsAudioSource } from './windows-audio.js';
import { createWindowsAgentVoice } from './windows-agent-voice.js';
import { windowsRecognition } from './windows-recognition.js';

export function windowsCaptionRecognition(config = {}) {
  const recognitionEngine = config.recognitionEngine ?? 'system';
  if (!['system', 'sensevoice'].includes(recognitionEngine)) throw new ControlError('INVALID_REQUEST', '请选择有效的字幕识别引擎。');
  const fields = { recognitionEngine };
  if (config.recognitionLanguage) fields.recognitionLanguage = windowsRecognition({ language: config.recognitionLanguage }).language;
  for (const key of ['recognitionPython', 'recognitionModelDirectory']) {
    const value = config[key] ?? '';
    if (typeof value !== 'string' || value.length > 4096 || value.includes('\0')) throw new ControlError('INVALID_REQUEST', '识别模型路径无效。');
    fields[key] = value.trim();
  }
  return fields;
}

// Conservative local phrase matching. Only select actions present in this
// model's supported catalog; no cloud classifier or transcript upload.
const danceLabels = danceActions.map(id => [id, builtInActions[id].label]);
const declinedAction = new RegExp('(?:不要|不能|不想|不会|别|不必|无法).{0,20}(?:挥手|点头|鞠躬|跳.{0,4}舞|飞吻|摆姿势|'
  + danceLabels.map(([, label]) => label).join('|') + ')', 'u');
const danceCaptionRules = danceLabels.map(([id, label]) => [id, new RegExp('(?:我来|我给你|给你).{0,5}' + label, 'u')]);

export function windowsCaptionAction(text, { actions = [], expressions = [] } = {}) {
  if (/[“”「」『』"'`]/u.test(text) || declinedAction.test(text)) return undefined;
  const available = new Set(actions.map(action => action.id));
  const rules = [
    ['wave', /(?:我来|我向你|我朝你|给你|向你|朝你).{0,5}挥(?:挥)?手/u],
    ['nod', /(?:我|向你).{0,4}点(?:点)?头/u],
    ['bow', /(?:我|向你|给你).{0,5}鞠(?:个|一)?躬/u],
    ...danceCaptionRules,
    [[...danceActions, 'dance'].find(id => available.has(id)), /(?:我来|我给你|给你).{0,5}跳(?:一支|个|一段)?舞/u],
    ['kiss', /(?:给你|送你).{0,4}飞吻/u],
    ['pose', /(?:我来|我给你).{0,4}摆(?:个|一个)?姿势/u],
  ];
  const action = rules.find(([id, pattern]) => available.has(id) && pattern.test(text))?.[0];
  const expression = expressions.some(item => item.id === 'smile') && /我微笑/u.test(text) ? 'smile' : undefined;
  return action || expression ? { action, expression } : undefined;
}

export function createWindowsDoubaoCaptions(options) {
  let autoActions = false;
  const history = [];
  let partial = '';
  let recognition = windowsCaptionRecognition();
  let audioSource = 'system';
  let microphone;
  let lastOutputAt = -Infinity;
  const present = state => ({ ...state, text: [...history, partial].filter(Boolean).join('\n'), captureScope: audioSource === 'doubao' ? 'doubao-process-tree' : 'default-output-mix',
    ...(microphone && { micStatus: microphone.state().problem || (microphone.state().enabled
      ? '正在本机识别麦克风动作请求；播放声音时忽略回声，建议使用耳机。' : '麦克风动作监听已停止。') }),
    message: state.message === '正在显示豆包的语音字幕。' ? audioSource === 'doubao' ? state.message : '正在显示默认扬声器的语音字幕（包含其他应用声音）。'
      : state.message === '已收到豆包音频，正在识别…' && audioSource === 'system' ? '已收到扬声器音频，正在本机识别…' : state.message });
  const controller = createDoubaoCaptions({
    ...options,
    launch: (binary, flags) => {
      const senseVoice = recognition.recognitionEngine === 'sensevoice';
      const sourceFlag = audioSource === 'doubao' ? '--doubao' : '--system-output';
      const language = recognition.recognitionLanguage ? ['--language', recognition.recognitionLanguage] : [];
      return (options.launch ?? spawn)(senseVoice ? recognition.recognitionPython : binary,
        senseVoice ? ['-I', '-u', '-X', 'utf8', options.senseVoiceScript, recognition.recognitionModelDirectory,
          '--capture', binary, sourceFlag, ...language] : [sourceFlag, ...language, ...flags],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    },
    onState: state => {
      if (state.phase === 'idle') { microphone?.stop(); microphone = undefined; }
      options.onState(present(state));
    },
    onLevel: level => {
      if (level > 0.02) lastOutputAt = Date.now();
      options.onLevel(level);
    },
    onCaption: (text, final) => {
      if (!text) { history.length = 0; partial = ''; }
      else if (final) {
        history.push(text); partial = '';
        while (history.length > 1 && history.join('\n').length > 6000) history.shift();
      } else partial = text;
      const handled = options.onCaption(text, final);
      if (final && autoActions && !handled) {
        const choice = windowsCaptionAction(text, options.getCandidates());
        if (choice) options.onAction(choice);
      }
      return handled;
    },
  });
  return { ...controller, state: () => present(controller.state()), start(value = {}) {
    if (value.systemOutput !== true) throw new ControlError('AUDIO_CAPTURE_CONSENT', '请先勾选允许采集所选来源的声音。');
    if (!controller.running()) {
      audioSource = windowsAudioSource(value.audioSource ?? 'system', options.audioCapabilities);
      recognition = windowsCaptionRecognition(value);
      if (recognition.recognitionEngine === 'sensevoice') {
        if (!recognition.recognitionPython || !recognition.recognitionModelDirectory || !options.senseVoiceScript)
          throw new ControlError('ASR_SETUP', '请先安装 SenseVoice，并填写 Python 路径和模型目录。');
      }
      autoActions = value.autoActions === true;
    }
    const started = controller.start({ ...value, ...(recognition.recognitionEngine === 'sensevoice' ? { listen: false } : {}) });
    if (value.listen && recognition.recognitionEngine === 'sensevoice' && !microphone) {
      microphone = createWindowsAgentVoice({ launch: options.launch, captureBinary: options.binary,
        senseVoiceScript: options.senseVoiceScript,
        send: async text => {
          if (controller.running() && Date.now() - lastOutputAt > 1200) options.onInput(text);
        },
        onState: () => options.onState(present(controller.state())),
      });
      microphone.start({}, { engine: 'sensevoice', python: recognition.recognitionPython, modelDirectory: recognition.recognitionModelDirectory,
        ...(recognition.recognitionLanguage && { language: recognition.recognitionLanguage }) });
    }
    return present(started);
  } };
}

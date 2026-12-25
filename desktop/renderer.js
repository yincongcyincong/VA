import { loadAvatar } from './avatar.js';
import { createVoice } from './voice.js';
import { textSpeechDuration } from './speech-motion.js';
import { createDoubaoPlayback } from './doubao-playback.js';
import { dialoguePages } from './dialogue-text.js';
import { createAgentMicrophone } from './agent-microphone.js';

const stage = document.getElementById('stage');
const notice = document.getElementById('notice');
const nameplate = document.getElementById('character-name');
const voice = createVoice();
const microphone = createAgentMicrophone({ write: window.va.agentAudio, lost: window.va.agentAudioLost });
window.va.onAgentAudioStop(id => microphone.stop(id));
let avatar;
let portrait = false;
let motionPlayback;
let speechPlayback;
let staged;
const doubao = createDoubaoPlayback({ getAvatar: () => avatar });
window.va.onDoubaoOutput(event => {
  if (speechPlayback && event.type.startsWith('client-speech')) return;
  doubao.output(event);
});

function showName(name) {
  document.getElementById('display-name').textContent = name;
  nameplate.title = `${name} · 拖动角色`;
  nameplate.hidden = false;
}
window.va.onCharacterName(showName);
const activityButton = document.getElementById('agent-activity');
activityButton.addEventListener('click', () => window.va.openActivity());
window.va.onActivity(activity => {
  nameplate.classList.toggle('working', Boolean(activity));
  activityButton.hidden = !activity;
  if (!activity) return;
  activityButton.dataset.phase = activity.phase;
  activityButton.textContent = activity.agent + ' · ' + activity.label + (activity.canOpen ? ' ↗' : '');
  activityButton.disabled = !activity.canOpen;
  activityButton.title = activity.canOpen ? activity.hint : activity.label;
});
window.va.onControlsVisibility(visible => nameplate.classList.toggle('visible', visible));
new ResizeObserver(() => {
  const { top, width, height } = nameplate.getBoundingClientRect();
  window.va.nameplateBounds({ top, width, height });
}).observe(nameplate);

function message(text = '') {
  notice.textContent = text;
  notice.hidden = !text;
}

async function checkAvatar(model, deadline = Infinity) {
  try {
    const next = await loadAvatar(stage, model);
    if (Date.now() > deadline) {
      next.dispose();
      throw new Error('模型加载超时。');
    }
    return next;
  } catch (error) {
    console.error(error);
    if (error.message?.includes('WebGL')) throw new Error('无法初始化桌面 3D 渲染。');
    throw new Error(`模型检测失败（${model.name}）。${error.message || '请检查模型和贴图。'}`);
  }
}

function clearStaged() {
  clearTimeout(staged?.timer);
  staged?.avatar.dispose();
  staged = undefined;
}

function activateAvatar(next) {
  try {
    next.showPortrait(portrait);
    next.mount();
  } catch (error) {
    next.dispose();
    throw error;
  }
  avatar?.dispose();
  avatar = next;
  message();
}

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

function startBubble(text, segment, minimumPageTime) {
  const pages = dialoguePages(segment);
  let page = 0;
  window.va.bubble(text, pages[0]);
  let timer;
  return {
    paginate(duration) {
      const pageTime = Math.max(minimumPageTime, duration / pages.length);
      if (pages.length > 1) timer = setInterval(() => {
        window.va.bubble(text, pages[++page]);
        if (page === pages.length - 1) clearInterval(timer);
      }, pageTime);
      return pageTime * pages.length;
    },
    stopPagination() { clearInterval(timer); },
  };
}

async function perform({ plan, selfie }) {
  doubao.stopDance();
  const controller = new AbortController();
  const { signal } = controller;
  motionPlayback = controller;
  try {
    const motionMs = plan.seconds * 1000;
    avatar.play(plan);
    const shutterTime = Math.min(850, motionMs / 2);
    const shot = selfie ? delay(shutterTime, signal).then(() => avatar.capture(true)) : undefined;
    const [image] = await Promise.all([shot, delay(motionMs, signal)]);
    return { image };
  } finally {
    controller.abort();
    if (motionPlayback === controller) {
      motionPlayback = undefined;
      avatar?.play();
    }
  }
}

async function speak({ id, face, speech, segments, speakingStyle }) {
  doubao.stopClientSpeech();
  const controller = new AbortController();
  const { signal } = controller;
  speechPlayback = controller;
  let dialogue;
  async function prepare(segment, onStart) {
    if (!segment?.spokenText) return {};
    try {
      return await voice.prepare(id, segment.spokenText, signal, onStart);
    } catch (error) {
      if (signal.aborted) return {};
      return { warning: error.message.replace(/^Error invoking remote method 'va:speech': Error: /, '') };
    }
  }
  try {
    let voiceWarning;
    let prepared = prepare(segments[0], () => {
      const first = segments[0];
      dialogue.paginate(textSpeechDuration(first.text, speakingStyle));
      avatar.speak(first.text, speakingStyle, 300_000, voice.level, face);
      window.va.replyPlaying(id);
    });
    for (const [index, segment] of segments.entries()) {
      dialogue?.stopPagination();
      dialogue = startBubble(speech, segment.text, segments.length === 1 ? 1800 : 0);
      const { audio, warning, playback: streamed, remaining } = await prepared;
      signal.throwIfAborted();
      voiceWarning ??= warning;
      if (streamed) {
        avatar.finishSpeechIn(remaining);
        prepared = prepare(segments[index + 1]);
        await streamed;
        avatar.stopSpeaking();
        continue;
      }
      const duration = audio ? audio.duration * 1000 : textSpeechDuration(segment.text, speakingStyle);
      const subtitleDuration = dialogue.paginate(duration);
      avatar.speak(segment.text, speakingStyle, duration, audio ? voice.level : undefined, face);
      const playback = audio && voice.play(audio, signal);
      if (audio) window.va.replyPlaying(id);
      prepared = prepare(segments[index + 1]);
      await Promise.all([delay(subtitleDuration, signal), playback]);
      avatar.stopSpeaking();
    }
    return { voiceWarning };
  } finally {
    controller.abort();
    dialogue?.stopPagination();
    if (speechPlayback === controller) {
      speechPlayback = undefined;
      avatar?.stopSpeaking();
      window.va.bubble('', '');
    }
  }
}

let press;
stage.addEventListener('pointerdown', event => {
  if (event.button === 0 && event.isPrimary) press = { id: event.pointerId, x: event.clientX, y: event.clientY };
});
stage.addEventListener('pointermove', event => {
  if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 6) press = undefined;
});
stage.addEventListener('pointercancel', () => { press = undefined; });
stage.addEventListener('pointerup', event => {
  const clicked = press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) <= 6;
  press = undefined;
  if (clicked && avatar?.hits(event.clientX, event.clientY)) window.va.pet();
});
window.va.onCommand(async command => {
  switch (command.type) {
    case 'decode-reference': {
      const decoder = new OfflineAudioContext(1, 1, 16_000);
      const audio = await decoder.decodeAudioData(command.audio);
      if (audio.duration > 30) throw new Error('参考录音最长支持 30 秒。');
      const channels = Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index));
      const pcm = new DataView(new ArrayBuffer(audio.length * 2));
      for (let index = 0; index < audio.length; index++) {
        const mono = channels.reduce((sum, channel) => sum + channel[index], 0) / channels.length;
        pcm.setInt16(index * 2, Math.round(Math.max(-1, Math.min(1, mono)) * 32767), true);
      }
      return pcm.buffer;
    }
    case 'windows-motion-profiles':
      avatar?.setWindowsMotionProfiles?.(command.profiles);
      staged?.avatar.setWindowsMotionProfiles?.(command.profiles);
      return;
    case 'agent-audio-start': return await microphone.start(command.captureId);
    case 'idle-motion':
      return !motionPlayback && !speechPlayback && avatar?.playIdleMotion(command.plan);
    case 'ambient-idle':
      return avatar?.setIdle(command.plan);
    case 'stop-idle-motion':
      avatar?.stopIdleMotion();
      return;
    case 'doubao-dance':
      if (motionPlayback) return false;
      if (command.replaceDance) doubao.stopDance();
      return doubao.dance(command.plan);
    case 'perform': return await perform(command);
    case 'speak': return await speak(command);
    case 'stop':
      if (command.motion) {
        motionPlayback?.abort();
        doubao.stopDance();
        avatar?.stopIdleMotion();
      }
      if (command.speech) {
        speechPlayback?.abort();
        doubao.stopClientSpeech();
      }
      return;
    case 'photo': return avatar.capture();
    case 'view':
      portrait = command.mode === 'portrait';
      return avatar?.showPortrait(portrait);
    case 'model-check': {
      clearStaged();
      const next = await checkAvatar(command.model, command.deadline);
      const report = { textureWarning: next.textureWarning, media: next.media };
      if (command.checkOnly) next.dispose();
      else staged = { key: command.model.url, avatar: next, timer: setTimeout(clearStaged, 12_000) };
      return report;
    }
    case 'model-discard':
      return clearStaged();
    case 'model-activate': {
      if (staged?.key !== command.key) throw new Error('模型检测结果已过期，请重新选择文件。');
      const next = staged.avatar;
      clearTimeout(staged.timer);
      staged = undefined;
      portrait = command.portrait;
      doubao.stopDance();
      doubao.stopClientSpeech();
      next.setIdle(command.idle);
      activateAvatar(next);
      return;
    }
  }
});

try {
  const [initialModel, view, name] = await Promise.all([
    window.va.initialModel(), window.va.initialView(), window.va.characterName(),
  ]);
  showName(name);
  portrait = view === 'portrait';
  const initial = await checkAvatar(initialModel);
  activateAvatar(initial);
  window.va.report({ state: 'ready', textureWarning: initial.textureWarning, media: initial.media });
} catch (error) {
  const detail = error.message;
  message(detail);
  window.va.report({ state: 'error', detail });
}

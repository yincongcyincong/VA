import { markChoice, onChoice } from './settings-tabs.js';
import { currentLanguage, setText, t } from './ui-language.js';

const byId = id => document.getElementById(id);
const call = window.va.localChat;
const modes = byId('mode');
const providers = byId('providers');
const configuration = byId('configuration');
const binding = byId('binding');
const createSession = byId('create-session');
const clearSessions = byId('clear-sessions');
const deepSeekRole = byId('deepseek-role');
const installDeepSeekRole = byId('deepseek-install-role');
const sessions = byId('session-history');
const routeConfiguration = byId('route-configuration');
const status = byId('chat-status');
const clientStatus = byId('doubao-bind-status');
const captionStart = byId('doubao-caption-start');
const captionStop = byId('doubao-caption-stop');
const captionActions = byId('doubao-caption-actions');
const listenActions = byId('doubao-listen-actions');
const captionStatus = byId('doubao-caption-status');
const voicePromptSync = byId('doubao-voice-context');
const voicePromptCopy = byId('doubao-voice-copy');
const voiceStart = byId('agent-voice-start');
const voiceStop = byId('agent-voice-stop');
const checkConnection = byId('check-connection');
const diagnosticChecks = byId('diagnostic-checks');
const interactionStages = {
  recognized: '已识别麦克风输入', sending: '正在发送', waiting: '已交给 Agent，等待回复', reply: '已收到回复',
  queued: '正在等待显示回复', synthesizing: '正在准备语音', subtitle: '正在显示字幕',
  speaking: '正在朗读', completed: '回复已展示完毕', action: '已安排角色动作',
  voiceWarning: '语音准备异常，请检查音色设置', canceled: '已停止', failed: '处理失败',
};
const interactionProblems = {
  AGENT_SESSION: '请检查绑定的会话。',
  AGENT_SESSION_CHANGED: '会话已切换，请重新开启语音输入。',
  AGENT_SESSION_ARCHIVED: '当前会话已归档，请重新绑定。',
  AGENT_LAUNCH: '请检查 Agent 是否已安装及命令路径。',
  AGENT_WORKDIR: '请选择可用的 Agent 工作目录。',
  AGENT_TIMEOUT: 'Agent 回复超时，请检查会话是否繁忙。',
  CLIENT_ROUTE: '请重新绑定豆包对话。',
  AX_PERMISSION: '请允许 VA 使用辅助功能。',
  TIMEOUT: '等待超时，请检查当前接入和会话。',
  REPLY_QUEUE_FULL: '显示队列已满，稍后再试。',
};

function renderInteraction(last) {
  const message = last && (interactionStages[last.stage] ?? '未知阶段');
  const problem = last?.code && interactionProblems[last.code];
  setText(byId('last-interaction'), () => last
    ? [t('最近交互'), new Date(last.updatedAt).toLocaleTimeString(currentLanguage()), t(message),
      problem ? t(problem) : last.code].filter(Boolean).join(' · ')
    : t('还没有接收到对话。'));
}

let current;
let working = false;
let changingVoice = false;
let voiceInput = {};
let sessionListKey;
let revision = 0;

function errorText(error) {
  return error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

function renderCaptions(state) {
  const running = state.phase !== 'idle';
  captionStart.disabled = captionActions.disabled = listenActions.disabled = running;
  const systemOutput = byId('doubao-system-output');
  if (systemOutput) {
    systemOutput.disabled = running;
    captionStart.disabled ||= !systemOutput.checked;
  }
  if (current?.platform === 'win32' && byId('doubao-audio-source')) byId('doubao-audio-source').disabled = running;
  captionStop.disabled = !running;
  setText(captionStatus, state.message);
  byId('doubao-caption-text').textContent = state.text;
  const micStatus = byId('doubao-mic-status');
  setText(micStatus, state.micStatus ?? '');
  micStatus.hidden = !state.micStatus;
}

function controls() {
  const busy = working || !current || current.busy;
  for (const group of [modes, providers, configuration, routeConfiguration]) {
    for (const control of group.querySelectorAll('button, input')) control.disabled = Boolean(busy);
  }
  if (current?.platform === 'win32') {
    if (current.integration.mode === 'doubao-client') {
      const description = byId('doubao-captions-panel').querySelector('p');
      setText(description, () => t('在豆包客户端开始通话或朗读，再开启字幕。全程本机识别，不保存录音。通话保留豆包原声，VA 跟随口型。')
        + ' ' + t(current.audioCapabilities?.detail ?? '选择豆包独立采音可避免其他应用声音混入字幕。'));
      const consentLabel = value => value === 'doubao'
        ? ' 允许采集豆包播放声音（不包含其他应用）' : ' 允许采集默认扬声器的所有播放声音（包含其他应用）';
      if (!byId('doubao-audio-source')) {
        const label = document.createElement('label');
        const caption = document.createTextNode('');
        setText(caption, '字幕音频来源');
        const select = document.createElement('select');
        select.id = 'doubao-audio-source';
        for (const [value, text] of [['doubao', '仅豆包声音'], ['system', '默认扬声器混音（包含其他应用）']]) {
          const option = new Option('', value);
          setText(option, text);
          option.disabled = value === 'doubao' && !current.audioCapabilities?.processLoopback;
          select.append(option);
        }
        select.value = current.audioSource ?? 'system';
        select.addEventListener('change', () => {
          const consent = byId('doubao-system-output');
          consent.checked = false;
          setText(consent.parentElement.lastChild, consentLabel(select.value));
          captionStart.disabled = true;
        });
        label.append(caption, select);
        description.after(label);
      }
      if (!byId('doubao-system-output')) {
        const label = document.createElement('label');
        label.className = 'toggle';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.id = 'doubao-system-output';
        input.checked = current.captions?.phase !== 'idle';
        input.disabled = current.captions?.phase !== 'idle';
        input.addEventListener('change', () => { captionStart.disabled = !input.checked; });
        const text = document.createTextNode('');
        setText(text, consentLabel(byId('doubao-audio-source').value));
        label.append(input, text);
        byId('doubao-audio-source').closest('label').after(label);
        const actionLabel = captionActions.closest('label');
        setText(actionLabel.lastChild, ' 根据语音中明确的动作词执行动作');
      }
      captionStart.disabled ||= !byId('doubao-system-output').checked;
      byId('doubao-caption-privacy').hidden = true;
    }
  }
  for (const control of binding.elements) control.disabled = Boolean(busy || !current?.provider);
  createSession.disabled = Boolean(busy || !current?.provider);
  clearSessions.disabled = Boolean(busy || !current?.hasSessionRecords);
  installDeepSeekRole.disabled = Boolean(busy || !current?.sessionId);
  if (current?.platform === 'win32') {
    voiceStart.disabled = Boolean(busy || changingVoice || !current?.sessionId || voiceInput.enabled);
  } else {
    voiceStart.disabled = Boolean(current?.platform === 'win32' || busy || changingVoice || !current?.sessionId || voiceInput.enabled);
  }
  voiceStop.disabled = changingVoice || !voiceInput.enabled;
  for (const control of sessions.querySelectorAll('button')) control.disabled = Boolean(busy || control.dataset.unavailable);
  const bound = Boolean(current?.client?.title);
  byId('doubao-client-bind').disabled = Boolean(busy);
  byId('doubao-client-unbind').disabled = Boolean(busy || !bound);
  for (const id of ['doubao-client-context', 'doubao-client-read']) {
    byId(id).disabled = Boolean(busy || !bound || current.client.problem);
  }
  voicePromptSync.disabled = Boolean(busy || !bound || current.client.problem);
  voicePromptCopy.disabled = working || !current;
}

function renderAgentVoice(state) {
  voiceInput = state ?? {};
  const windows = current?.platform === 'win32';
  const { message, problem, text: transcript } = voiceInput;
  setText(byId('agent-voice-status'), () => [message && t(message),
    problem && (windows ? t('错误：{0}', t(problem)) : t(problem))].filter(Boolean).join(' ')
    || (windows ? t('使用 Windows 本机语音识别，需安装对应语言的语音识别组件并允许桌面应用使用麦克风。') : ''));
  const text = byId('agent-voice-text');
  if (windows && transcript) setText(text, '最近识别：{0}', transcript);
  else setText(text, () => transcript ?? '');
  text.hidden = !transcript;
  controls();
}

async function changeVoice(operation) {
  changingVoice = true;
  controls();
  try {
    renderAgentVoice(await call(operation));
  } catch (error) {
    renderAgentVoice({ ...voiceInput, problem: errorText(error) });
  } finally {
    changingVoice = false;
    controls();
  }
}

function sessionButton(text, handle) {
  const button = document.createElement('button');
  button.type = 'button';
  setText(button, text);
  button.addEventListener('click', handle);
  return button;
}

function renderSessions(provider, history) {
  const records = history.filter(record => record.provider === provider);
  const key = JSON.stringify([provider, records]);
  if (key === sessionListKey) return;
  sessionListKey = key;
  const empty = byId('session-empty');
  empty.hidden = records.length > 0;
  setText(empty, provider ? '这个 Agent 还没有绑定记录。' : '选择一个 Agent 查看绑定记录。');
  sessions.replaceChildren(...records.map(record => {
    const item = document.createElement('li');
    const info = document.createElement('div');
    const title = document.createElement('strong');
    const id = document.createElement('code');
    const cwd = document.createElement('p');
    if (record.title) title.textContent = record.title;
    else setText(title, '未命名会话');
    id.textContent = record.id;
    cwd.textContent = record.cwd;
    info.append(title, id, cwd);
    if (record.boundAt) {
      const time = document.createElement('time');
      time.dateTime = record.boundAt;
      setText(time, () => new Date(record.boundAt).toLocaleString(currentLanguage()));
      info.append(time);
    }
    if (record.bound) {
      const badge = document.createElement('p');
      setText(badge, record.active ? '已绑定 · 当前发送目标' : '已绑定');
      info.append(badge);
    }
    const actions = document.createElement('div');
    actions.className = 'row';
    const restore = sessionButton(record.active ? '当前发送目标' : record.bound ? '设为发送目标' : '重新绑定',
      () => void edit('restore-session', record.ref, '已绑定会话并设为发送目标。'));
    if (record.active) restore.dataset.unavailable = 'true';
    actions.append(restore);
    if (record.canOpen && provider === 'antigravity') {
      actions.append(sessionButton('在终端打开', () => void edit('open-session-in-terminal', record.ref,
        '已将 Antigravity 会话交给终端打开。')));
    } else if (record.canOpen) {
      actions.append(sessionButton('打开并绑定', () => void edit('open-session', record.ref, '已打开会话并接收它的新回复。')));
    }
    const unbind = sessionButton('解除绑定', () => void edit('unbind-session', record.ref, '已解除绑定，会话仍保存在记录中。'));
    if (!record.bound) unbind.dataset.unavailable = 'true';
    actions.append(unbind);
    actions.append(sessionButton('移除记录', () => void edit('clear-sessions', { ref: record.ref }, '已移除绑定记录。')));
    item.append(info, actions);
    return item;
  }));
}

function render(state, syncFields = false) {
  const { mode, route } = state.integration;
  const local = mode === 'local';
  const client = mode === 'doubao-client';
  syncFields ||= mode !== current?.integration.mode || state.provider !== current?.provider ||
    state.workingDirectory !== current?.workingDirectory;
  if (mode !== current?.integration.mode || state.provider !== current?.provider ||
      state.sessionId !== current?.sessionId || state.client?.title !== current?.client?.title ||
      route?.target !== current?.integration.route?.target) diagnosticChecks.hidden = true;
  current = state;
  renderInteraction(state.lastInteraction);
  if (state.platform === 'win32') {
    configuration.classList.add('windows-agent-form');
    const save = configuration.querySelector('button[type="submit"]');
    setText(save, '保存设置');
    save.classList.add('primary');
  }

  markChoice(modes, mode);
  byId('shared-panel').hidden = !state.groupHost;
  modes.hidden = Boolean(state.groupHost);
  if (state.groupAgent) setText(byId('shared-host'), '主角色 {0} 调度 · {1} · {2}', state.groupHost,
    state.groupAgent.provider, state.groupAgent.sessionId || t('首次发言时创建'));
  else if (state.groupHost) setText(byId('shared-host'), '由角色 {0} 的会话控制。请在主角色设置中切换会话和开启麦克风。', state.groupHost);
  byId('local-panel').hidden = byId('session-panel').hidden = !local;
  byId('agent-voice-panel').hidden = !local;
  byId('antigravity-binding-help').hidden = !local || state.provider !== 'antigravity';
  deepSeekRole.hidden = state.platform === 'win32' || !local || state.provider !== 'deepseekharness';
  if (state.platform === 'win32') deepSeekRole.hidden = !local || state.provider !== 'deepseekharness';
  byId('doubao-client-panel').hidden = byId('doubao-captions-panel').hidden = !client;
  routeConfiguration.hidden = !route;
  byId('openclaw-fields').hidden = mode !== 'openclaw';
  const activeTitle = state.sessionHistory?.find(record => record.active)?.title;
  setText(byId('connection'), () => local ? [
    state.provider ? t(state.label) + ' · ' + (state.sessionId
      ? t('发送到 {0}', activeTitle || state.sessionId) : t('未选择发送会话')) : t('请选择 Agent'),
  ].join(' · ')
    : state.groupAgent ? t('独立子会话') : state.groupHost ? t('共享会话') : route ? (route.target ? t('接收频道回复 · {0}', route.target) : t('请配置目标频道'))
      : client ? (state.client?.title || t('未绑定本机对话')) : t('智能体接入已关闭'));

  if (local) {
    renderAgentVoice(state.voiceInput);
    markChoice(providers, state.provider);
    renderSessions(state.provider, state.sessionHistory ?? []);
    if (syncFields) {
      configuration.elements.cwd.value = state.workingDirectory;
      configuration.elements.cwd.placeholder = state.launchDirectory;
      configuration.elements.speak.checked = state.speakReplies;
      configuration.elements.narration.value = state.replyNarration ?? 'brief';
    }
  }
  if (client) {
    setText(byId('doubao-caption-prompt-status'), state.captionPromptStatus ?? '');
    if (syncFields) {
      captionActions.checked = state.autoActions;
      listenActions.checked = state.listenForActions;

    }
    renderCaptions(state.captions);
  } else setText(clientStatus, '');
  setText(byId('doubao-client-hint'), state.client?.problem ||
    (state.client?.contextSent ? '已将角色能力发到这条豆包对话。' : ''));
  if (route && syncFields) {
    for (const field of ['target', 'channel', 'accountId', 'sessionKey']) routeConfiguration.elements[field].value = route[field];
    routeConfiguration.elements.speak.checked = route.speakReplies;
  }
  controls();
}

async function refresh() {
  const requested = ++revision;
  try {
    const result = await call('status');
    if (requested === revision && !working) render(result);
  } catch (error) {
    if (requested === revision) setText(status, errorText(error));
  }
}

async function edit(operation, value, success = '', pending = '') {
  if (working) return false;
  revision++;
  const feedback = operation.startsWith('doubao-voice-') ? byId('doubao-voice-prompt-status')
    : operation.startsWith('doubao-client-') ? clientStatus : status;
  working = true;
  setText(feedback, pending);
  controls();
  try {
    const result = await call(operation, value);
    render(result, true);
    setText(feedback, typeof success === 'function' ? () => success(result) : success);
    return true;
  } catch (error) {
    setText(feedback, errorText(error));
    return false;
  } finally {
    working = false;
    controls();
    if (operation === 'open-session') void refresh();
  }
}

onChoice(modes, mode => {
  if (mode !== current?.integration.mode) void edit('integration', { mode });
});
onChoice(providers, provider => {
  if (provider !== current?.provider) void edit('configure', { provider });
});
byId('shared-leave').onclick = async () => {
  try {
    const { current } = await window.va.group('group-status');
    await window.va.group('group-leave', { id: current });
  } catch (error) { setText(byId('shared-host'), error.message); }
};
configuration.addEventListener('submit', event => {
  event.preventDefault();
  const { cwd, speak, narration } = configuration.elements;
  void edit('configure', { cwd: cwd.value, speakReplies: speak.checked, replyNarration: narration.value }, '已保存 Agent。');
});
binding.addEventListener('submit', async event => {
  event.preventDefault();
  if (await edit('bind', binding.elements.session.value, '已绑定并设为发送目标。')) binding.reset();
});
createSession.addEventListener('click', () => {
  void edit('create-session', undefined, ({ label, openedSession }) => {
    if (openedSession.sessionId) return t('已打开并绑定 {0} 的新会话。', t(label));
    if (openedSession.application === 'deepseek') return t('已启动 {0}。可从它的侧栏创建会话。', label);
    return t('已打开 {0}。开始聊天后，可用新会话的 ID 绑定 VA。', t(label));
  }, '正在打开 Agent…');
});
clearSessions.addEventListener('click', () => {
  if (!current?.provider) return;
  void edit('clear-sessions', { provider: current.provider }, ({ removed }) => t('已清理 {0} 条绑定记录。', removed));
});
installDeepSeekRole.addEventListener('click', () => {
  void edit('deepseek-install-role', undefined, ({ deepSeekRole }) => t(deepSeekRole.restart
    ? '已配置角色能力。退出并重新打开 DeepSeek Harness 后生效。' : '角色能力已配置。'));
});
routeConfiguration.addEventListener('submit', event => {
  event.preventDefault();
  const { target, channel, accountId, sessionKey, speak } = routeConfiguration.elements;
  void edit('integration', { mode: current.integration.mode, route: { target: target.value, channel: channel.value,
    accountId: accountId.value, sessionKey: sessionKey.value, speakReplies: speak.checked } }, '已保存频道。');
});
byId('config-file').addEventListener('click', async () => {
  try { setText(status, await call('open-config') || ''); }
  catch (error) { setText(status, errorText(error)); }
});
for (const [action, success, pending] of [
  ['open', '', ''],
  ['read', '', ''],
  ['bind', '已绑定豆包当前对话。', '正在识别豆包当前对话…'],
  ['unbind', '已解除绑定。', ''],
  ['context', '已同步角色 Prompt 和动作能力。', '正在同步角色 Prompt 和动作能力…'],
]) {
  const operation = 'doubao-client-' + action;
  byId(operation).addEventListener('click', () => void edit(operation, undefined, success, pending));
}
voicePromptSync.addEventListener('click', () =>
  void edit('doubao-voice-context', undefined, '已同步。请从同一条豆包对话拨打。', '正在同步通话提示词…'));
voicePromptCopy.addEventListener('click', () =>
  void edit('doubao-voice-copy', undefined, '已复制通话提示词。'));
captionStart.addEventListener('click', async () => {
  captionStart.disabled = captionActions.disabled = listenActions.disabled = true;
  try {
    renderCaptions(await call('doubao-caption-start', { autoActions: captionActions.checked, listen: listenActions.checked,
      ...(current?.platform === 'win32' ? { systemOutput: byId('doubao-system-output')?.checked === true,
        audioSource: byId('doubao-audio-source')?.value } : {}) }));
  } catch (error) {
    renderCaptions({ phase: 'idle', message: errorText(error), text: '' });
  }
});
captionStop.addEventListener('click', async () => {
  try { renderCaptions(await call('doubao-caption-stop')); }
  catch (error) { setText(captionStatus, errorText(error)); }
});
window.va.onDoubaoCaptions(renderCaptions);
window.va.onAgentVoice(renderAgentVoice);
window.va.onInteractionStatus(renderInteraction);
checkConnection.addEventListener('click', async () => {
  checkConnection.disabled = true;
  try {
    const result = await call('doctor');
    diagnosticChecks.replaceChildren(...result.checks.map(check => {
      const item = document.createElement('li');
      item.dataset.status = check.status;
      setText(item, check.messageSource ?? check.message, ...(check.messageValues ?? []));
      return item;
    }));
  } catch (error) {
    const item = document.createElement('li');
    item.dataset.status = 'error';
    setText(item, errorText(error));
    diagnosticChecks.replaceChildren(item);
  } finally {
    diagnosticChecks.hidden = false;
    checkConnection.disabled = false;
  }
});
voiceStart.addEventListener('click', () => void changeVoice('agent-voice-start'));
voiceStop.addEventListener('click', () => void changeVoice('agent-voice-stop'));
byId('doubao-caption-privacy').addEventListener('click', async () => {
  try { await window.va.openCapturePrivacy(); }
  catch (error) { setText(captionStatus, errorText(error)); }
});
window.va.onChatRefresh(() => { if (!working) void refresh(); });
window.addEventListener('focus', () => { if (!working) void refresh(); });
controls();
await refresh();

window.va.onVoiceChanged(() => { if (current?.platform === 'win32') void refresh(); });

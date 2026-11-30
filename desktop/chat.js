import { markChoice, onChoice } from './settings-tabs.js';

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
  captionStatus.textContent = state.message;
  byId('doubao-caption-text').textContent = state.text;
  const micStatus = byId('doubao-mic-status');
  micStatus.textContent = state.micStatus ?? '';
  micStatus.hidden = !state.micStatus;
}

function controls() {
  const busy = working || !current || current.busy;
  for (const group of [modes, providers, configuration, routeConfiguration]) {
    for (const control of group.querySelectorAll('button, input')) control.disabled = Boolean(busy);
  }
  if (current?.platform === 'win32') {
    const doubao = modes.querySelector('[data-choice="doubao-client"]');
    doubao.textContent = '豆包客户端';
    if (current.integration.mode === 'doubao-client') {
      const description = byId('doubao-captions-panel').querySelector('p');
      description.textContent = '实验性字幕：在豆包客户端开始通话或朗读，再开启字幕。Windows 在本机识别默认扬声器的所有播放声音，不保存录音。转写可能有错字，中英文指令的识别效果较差。请暂停其他应用的声音；切换输出设备后需重新开始。通话保留豆包原声，VA 跟随口型。';
      description.textContent = '在豆包客户端开始通话或朗读，再开启字幕。全程本机识别，不保存录音。通话保留豆包原声，VA 跟随口型。'
        + (current.audioCapabilities?.detail ?? '选择豆包独立采音可避免其他应用声音混入字幕。');
      if (!byId('doubao-audio-source')) {
        const label = document.createElement('label');
        label.textContent = '字幕音频来源';
        const select = document.createElement('select');
        select.id = 'doubao-audio-source';
        for (const [value, text] of [['doubao', '仅豆包声音'], ['system', '默认扬声器混音（包含其他应用）']]) {
          const option = new Option(text, value);
          option.disabled = value === 'doubao' && !current.audioCapabilities?.processLoopback;
          select.append(option);
        }
        select.value = current.audioSource ?? 'system';
        select.addEventListener('change', () => {
          const consent = byId('doubao-system-output');
          consent.checked = false;
          consent.parentElement.lastChild.textContent = select.value === 'doubao'
            ? ' 允许采集豆包播放声音（不包含其他应用）' : ' 允许采集默认扬声器的所有播放声音（包含其他应用）';
          captionStart.disabled = true;
        });
        label.append(select);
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
        label.append(input, byId('doubao-audio-source').value === 'doubao'
          ? ' 允许采集豆包播放声音（不包含其他应用）' : ' 允许采集默认扬声器的所有播放声音（包含其他应用）');
        byId('doubao-audio-source').closest('label').after(label);
        const actionLabel = captionActions.closest('label');
        actionLabel.lastChild.textContent = ' 根据语音中明确的动作词执行动作';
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
  byId('agent-voice-status').textContent = current?.platform === 'win32'
    ? [voiceInput.message, voiceInput.problem && '错误：' + voiceInput.problem].filter(Boolean).join(' ') || '使用 Windows 本机语音识别，需安装对应语言的语音识别组件并允许桌面应用使用麦克风。'
    : [voiceInput.message, voiceInput.problem].filter(Boolean).join(' ');
  const text = byId('agent-voice-text');
  text.textContent = voiceInput.text ?? '';
  if (current?.platform === 'win32' && voiceInput.text) text.textContent = '最近识别：' + voiceInput.text;
  text.hidden = !voiceInput.text;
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
  button.textContent = text;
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
  empty.textContent = provider ? '这个 Agent 还没有绑定记录。' : '选择一个 Agent 查看绑定记录。';
  sessions.replaceChildren(...records.map(record => {
    const item = document.createElement('li');
    const info = document.createElement('div');
    const title = document.createElement('strong');
    const id = document.createElement('code');
    const cwd = document.createElement('p');
    title.textContent = record.title || '未命名会话';
    id.textContent = record.id;
    cwd.textContent = record.cwd;
    info.append(title, id, cwd);
    if (record.boundAt) {
      const time = document.createElement('time');
      time.dateTime = record.boundAt;
      time.textContent = new Date(record.boundAt).toLocaleString();
      info.append(time);
    }
    if (record.bound) {
      const badge = document.createElement('p');
      badge.textContent = record.active ? '已绑定 · 当前发送目标' : '已绑定';
      info.append(badge);
    }
    const actions = document.createElement('div');
    actions.className = 'row';
    const restore = sessionButton(record.active ? '当前发送目标' : record.bound ? '设为发送目标' : '重新绑定',
      () => void edit('restore-session', record.ref, '已绑定会话并设为发送目标。'));
    if (record.active) restore.dataset.unavailable = 'true';
    actions.append(restore);
    if (record.canOpen) actions.append(sessionButton('打开并绑定',
      () => void edit('open-session', record.ref, '已打开会话并接收它的新回复。')));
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
    state.workingDirectory !== current?.workingDirectory || state.allowMultipleSessions !== current?.allowMultipleSessions;
  current = state;
  if (state.platform === 'win32') {
    configuration.classList.add('windows-agent-form');
    const save = configuration.querySelector('button[type="submit"]');
    save.textContent = '保存设置';
    save.classList.add('primary');
  }

  markChoice(modes, mode);
  byId('local-panel').hidden = byId('session-panel').hidden = !local;
  byId('agent-voice-panel').hidden = !local;
  deepSeekRole.hidden = state.platform === 'win32' || !local || state.provider !== 'deepseekharness';
  if (state.platform === 'win32') deepSeekRole.hidden = !local || state.provider !== 'deepseekharness';
  byId('doubao-client-panel').hidden = byId('doubao-captions-panel').hidden = !client;
  routeConfiguration.hidden = !route;
  byId('openclaw-fields').hidden = mode !== 'openclaw';
  const activeTitle = state.sessionHistory?.find(record => record.active)?.title;
  byId('connection').textContent = local ? [
    state.provider ? state.label + (state.sessionId ? ' · 发送到 ' + (activeTitle || state.sessionId) : ' · 未选择发送会话') : '请选择 Agent',
    '监听 ' + state.listeningCount + ' 条会话',
  ].join(' · ')
    : route ? (route.target ? '接收频道回复 · ' + route.target : '请配置目标频道')
      : client ? (state.client?.title || '未绑定本机对话') : '智能体接入已关闭';

  if (local) {
    renderAgentVoice(state.voiceInput);
    markChoice(providers, state.provider);
    renderSessions(state.provider, state.sessionHistory ?? []);
    if (syncFields) {
      configuration.elements.cwd.value = state.workingDirectory;
      configuration.elements.cwd.placeholder = state.launchDirectory;
      configuration.elements.speak.checked = state.speakReplies;
      configuration.elements.multiple.checked = state.allowMultipleSessions;
    }
  }
  if (client) {
    byId('doubao-caption-prompt-status').textContent = state.captionPromptStatus ?? '';
    if (syncFields) {
      captionActions.checked = state.autoActions;
      listenActions.checked = state.listenForActions;

    }
    renderCaptions(state.captions);
  } else clientStatus.textContent = '';
  byId('doubao-client-hint').textContent = state.client?.problem ||
    (state.client?.contextSent ? '已将角色能力发到这条豆包对话。' : '');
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
    if (requested === revision) status.textContent = errorText(error);
  }
}

async function edit(operation, value, success = '', pending = '') {
  if (working) return false;
  revision++;
  const feedback = operation.startsWith('doubao-voice-') ? byId('doubao-voice-prompt-status')
    : operation.startsWith('doubao-client-') ? clientStatus : status;
  working = true;
  feedback.textContent = pending;
  controls();
  try {
    const result = await call(operation, value);
    render(result, true);
    feedback.textContent = typeof success === 'function' ? success(result) : success;
    return true;
  } catch (error) {
    feedback.textContent = errorText(error);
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
configuration.addEventListener('submit', event => {
  event.preventDefault();
  const { cwd, speak, multiple } = configuration.elements;
  void edit('configure', { cwd: cwd.value, speakReplies: speak.checked, allowMultipleSessions: multiple.checked }, '已保存 Agent。');
});
binding.addEventListener('submit', async event => {
  event.preventDefault();
  if (await edit('bind', binding.elements.session.value, '已绑定并设为发送目标。')) binding.reset();
});
createSession.addEventListener('click', () => {
  void edit('create-session', undefined, ({ label, openedSession }) => {
    if (openedSession.sessionId) return `已打开并绑定 ${label} 的新会话。`;
    if (openedSession.application === 'deepseek') return `已启动 ${label}。可从它的侧栏创建会话。`;
    return `已打开 ${label}。开始聊天后，可用新会话的 ID 绑定 VA。`;
  }, '正在打开 Agent…');
});
clearSessions.addEventListener('click', () => {
  if (!current?.provider) return;
  void edit('clear-sessions', { provider: current.provider }, ({ removed }) => `已清理 ${removed} 条绑定记录。`);
});
installDeepSeekRole.addEventListener('click', () => {
  void edit('deepseek-install-role', undefined, ({ deepSeekRole }) => deepSeekRole.restart
    ? '已配置角色能力。退出并重新打开 DeepSeek Harness 后生效。' : '角色能力已配置。');
});
routeConfiguration.addEventListener('submit', event => {
  event.preventDefault();
  const { target, channel, accountId, sessionKey, speak } = routeConfiguration.elements;
  void edit('integration', { mode: current.integration.mode, route: { target: target.value, channel: channel.value,
    accountId: accountId.value, sessionKey: sessionKey.value, speakReplies: speak.checked } }, '已保存频道。');
});
byId('config-file').addEventListener('click', async () => {
  try { status.textContent = await call('open-config') || ''; }
  catch (error) { status.textContent = errorText(error); }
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
  catch (error) { captionStatus.textContent = errorText(error); }
});
window.va.onDoubaoCaptions(renderCaptions);
window.va.onAgentVoice(renderAgentVoice);
voiceStart.addEventListener('click', () => void changeVoice('agent-voice-start'));
voiceStop.addEventListener('click', () => void changeVoice('agent-voice-stop'));
byId('doubao-caption-privacy').addEventListener('click', async () => {
  try { await window.va.openCapturePrivacy(); }
  catch (error) { captionStatus.textContent = errorText(error); }
});
window.va.onChatRefresh(() => { if (!working) void refresh(); });
window.addEventListener('focus', () => { if (!working) void refresh(); });
controls();
await refresh();

window.va.onVoiceChanged(() => { if (current?.platform === 'win32') void refresh(); });

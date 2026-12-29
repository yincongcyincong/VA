import { screenIntervals, themeOptions, viewOptions } from './preferences.js';
import { speakingStyles } from './speech-motion.js';
import { choices, choiceValue, markChoice, onChoice } from './settings-tabs.js';
import { currentLanguage, registerStaticText, setAttribute, setLanguage, setText, t } from './ui-language.js';

const scale = document.getElementById('scale');
const value = document.getElementById('value');
const view = document.getElementById('view');
const theme = document.getElementById('theme');
const speakingStyle = document.getElementById('speaking-style');
const clickThrough = document.getElementById('click-through');
const screenWatch = document.getElementById('screen-watch');
const screenDestination = document.getElementById('screen-destination');
const screenInterval = document.getElementById('screen-interval');
const screenTiming = document.getElementById('screen-timing');
const musicDance = document.getElementById('music-dance');
const screenState = document.getElementById('screen-state');
const musicState = document.getElementById('music-state');
const status = document.getElementById('status');
const voiceScopeChoices = document.getElementById('voice-scope');
const modelVoiceOptions = document.getElementById('model-voice-options');
const modelVoiceSummary = document.getElementById('model-voice-summary');
const modelVoiceMode = document.getElementById('model-voice-mode');
const voiceProvider = document.getElementById('voice-provider');
const activeVoiceProvider = document.getElementById('active-voice-provider');
const systemVoicePicker = document.getElementById('system-voice-picker');
const systemVoiceMenu = document.getElementById('system-voice-menu');
const systemVoiceCurrent = document.getElementById('system-voice-current');
const systemVoiceChoices = document.getElementById('system-voice-choices');
const systemVoiceQuery = document.getElementById('system-voice-query');
const systemVoiceRefresh = document.getElementById('system-voice-refresh');
const systemVoiceResults = document.getElementById('system-voice-results');
const zipVoiceForm = document.getElementById('zipvoice-form');
const zipVoiceStatus = document.getElementById('zipvoice-status');
const zipVoiceRuntime = document.getElementById('zipvoice-runtime');
const referenceVoiceFields = document.getElementById('reference-voice-fields');
const referenceVoiceForms = [...document.querySelectorAll('form[data-reference-voice]')];
for (const form of referenceVoiceForms) form.append(referenceVoiceFields.content.cloneNode(true));
const alertRules = document.querySelectorAll('#panel-alerts select[data-setting]');
for (const select of alertRules) {
  select.append(new Option('开启', 'true'), new Option('关闭', 'false'));
  select.addEventListener('change', () => void update({ [select.dataset.setting]: select.value === 'true' }));
}
registerStaticText();
const voiceStatus = document.getElementById('voice-status');
const listen = document.getElementById('voice-preview');
const recognitionForm = document.getElementById('speech-recognition-form');
const agentMicLanguage = document.getElementById('agent-mic-language');
const modelSummary = document.getElementById('model-summary');
const modelStatus = document.getElementById('model-status');
const modelCapabilities = document.getElementById('model-capabilities');
const performanceCategories = document.getElementById('performance-categories');
const performanceActions = document.getElementById('performance-actions');
const performancePreview = document.getElementById('performance-preview');
const performanceStatus = document.getElementById('performance-status');
const dialogueForm = document.getElementById('action-dialogue');
const dialogueScope = document.getElementById('dialogue-scope');
const dialogueLines = document.getElementById('dialogue-lines');
const dialogueLabel = document.getElementById('dialogue-label');
const dialogueSave = document.getElementById('dialogue-save');
const dialogueReset = document.getElementById('dialogue-reset');
const dialoguePreview = document.getElementById('dialogue-preview');
const dialogueStatus = document.getElementById('dialogue-status');
const nameForm = document.getElementById('character-name-form');
const nameInput = document.getElementById('character-name');
const nameStatus = document.getElementById('character-name-status');
const rolePromptForm = document.getElementById('role-prompt-form');
const rolePromptInput = document.getElementById('role-prompt');
const rolePromptSave = rolePromptForm.querySelector('button[type=submit]');
const rolePromptStatus = document.getElementById('role-prompt-status');
let committedScale;
let previewingScale = false;
let lastName;
let lastRolePrompt;
let actionCatalog;
let actionReady = false;
let catalogKey;
let previewCategory = 'dance';
let previewAction = 'idle';
let actionModel;
let dialogueEditor;
let installedVoices;
let voiceListError = '';
let voiceOptionsKey;
let voiceSettings;
let voiceConfig;
let voiceScope = 'global';
let voiceEditorKey;
let voiceSelection;
let voiceRequest = 0;
let recognitionCheck = 0;
const languageNames = {
  'zh-CN': new Intl.DisplayNames('zh-Hans', { type: 'language' }),
  en: new Intl.DisplayNames('en', { type: 'language' }),
};

function renderModelReport(model) {
  const checked = model?.checked;
  modelCapabilities.hidden = !checked;
  if (!checked) return;
  const line = (id, label, values) => setText(document.getElementById(id), () =>
    t(label) + ' · ' + (values?.length ? values.join(t('、')) : t('无')));
  line('model-clips', '动画片段', model.clips);
  line('model-morphs', '表情目标', model.morphs);
  line('model-bones', '骨骼', model.bones);
}

function renderActionChoices() {
  const entries = Object.entries(actionCatalog.actions)
    .filter(([, item]) => item.category === previewCategory && !item.alternate);
  if (!entries.some(([id, item]) => id === previewAction && item.supported)) {
    previewAction = entries.find(([, item]) => item.supported)?.[0] ?? entries[0]?.[0];
  }
  performanceActions.replaceChildren();
  choices(performanceActions, entries.map(([id, item]) => [id, item.label]));
  for (const button of performanceActions.children) {
    const entry = actionCatalog.actions[button.dataset.choice];
    button.disabled = !actionReady || !entry.supported;
    if (!entry.supported) setAttribute(button, 'title', '当前模型缺少此动作需要的骨骼或动画');
  }
  markChoice(performanceCategories, previewCategory);
  markChoice(performanceActions, previewAction);
  performancePreview.disabled = !actionReady || !actionCatalog.actions[previewAction]?.supported;
  void refreshActionDialogue();
}

function renderPerformance(next, ready, model) {
  actionCatalog = next;
  actionReady = ready;
  const key = JSON.stringify({ next, ready });
  actionModel = model;
  if (catalogKey === key) {
    void refreshActionDialogue();
    return;
  }
  catalogKey = key;
  const categories = new Set(Object.values(next.actions).filter(item => !item.alternate).map(item => item.category));
  const groups = Object.entries(next.categories).filter(([id]) => categories.has(id));
  if (!categories.has(previewCategory)) previewCategory = groups[0]?.[0];
  performanceCategories.replaceChildren();
  choices(performanceCategories, groups);
  renderActionChoices();
  if (next.warning) setText(performanceStatus, next.warning);
}

onChoice(performanceCategories, id => {
  if (previewCategory === id) return;
  previewCategory = id;
  renderActionChoices();
});
onChoice(performanceActions, id => {
  previewAction = id;
  markChoice(performanceActions, previewAction);
  void refreshActionDialogue();
});

function showActionDialogue(editor, data) {
  const perModel = editor.scope === 'model';
  const lines = perModel ? data?.current : data?.global;
  setText(dialogueLabel, () => perModel ? t('{0}的台词', actionModel.name) : t('台词'));
  dialogueLines.value = lines?.join('\n') ?? '';
  dialogueLines.disabled = dialogueSave.disabled = !data;
  dialogueReset.disabled = !(perModel ? data?.custom : data?.globalCustom);
  dialoguePreview.disabled = !lines?.length;
}

async function refreshActionDialogue(force = false) {
  const modelKey = actionModel?.modelKey;
  dialogueScope.options[1].disabled = !modelKey;
  if (!modelKey) dialogueScope.value = 'global';
  const { value: scope } = dialogueScope;
  const key = JSON.stringify([previewAction, scope, modelKey, actionModel?.path]);
  if (!force && dialogueEditor?.key === key) return;
  const editor = { key, action: previewAction, scope, modelKey };
  dialogueEditor = editor;
  showActionDialogue(editor);
  setText(dialogueStatus, '');
  if (!actionCatalog?.actions[previewAction]) return;
  try {
    const data = await window.va.performance('dialogue', editor);
    if (dialogueEditor === editor) showActionDialogue(editor, data);
  } catch (error) {
    if (dialogueEditor === editor) setText(dialogueStatus, error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
  }
}

async function saveActionDialogue(lines) {
  const editor = dialogueEditor;
  dialogueSave.disabled = dialogueReset.disabled = true;
  try {
    const data = await window.va.performance('save-dialogue', { ...editor, lines });
    if (dialogueEditor === editor) {
      showActionDialogue(editor, data);
      setText(dialogueStatus, lines === null ? '已恢复默认台词。' : '已保存台词。');
    }
  } catch (error) {
    if (dialogueEditor === editor) {
      dialogueSave.disabled = dialogueReset.disabled = false;
      setText(dialogueStatus, error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
    }
  }
}

dialogueScope.addEventListener('change', () => void refreshActionDialogue());
dialogueForm.addEventListener('submit', event => {
  event.preventDefault();
  void saveActionDialogue(dialogueLines.value.split(/\r?\n/u).map(line => line.trim()).filter(Boolean));
});
dialogueReset.addEventListener('click', () => void saveActionDialogue(null));
dialoguePreview.addEventListener('click', async () => {
  const editor = dialogueEditor;
  dialoguePreview.disabled = true;
  try {
    await window.va.performance('preview-dialogue', editor);
  } catch (error) {
    if (dialogueEditor === editor) setText(dialogueStatus, error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
  } finally {
    if (dialogueEditor === editor) dialoguePreview.disabled = false;
  }
});
for (const operation of ['open', 'reload', 'preview']) {
  document.getElementById('performance-' + operation).addEventListener('click', async event => {
    const button = event.currentTarget;
    const action = previewAction;
    button.disabled = true;
    try {
      const result = await window.va.performance(operation, operation === 'preview' ? { action } : undefined);
      if (operation === 'reload') {
        render(result);
        void refreshActionDialogue(true);
      }
      setText(performanceStatus, () => operation === 'open' ? t(result || '')
        : operation === 'reload' ? t('配置已加载。') : t('正在预览「{0}」。', t(actionCatalog.actions[action]?.label ?? action)));
    } catch (error) {
      setText(performanceStatus, error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
    } finally {
      button.disabled = operation === 'preview' && (!actionReady || !actionCatalog?.actions[previewAction]?.supported);
    }
  });
}

const tabs = document.getElementById('settings-tabs');
const interfaceLanguage = document.getElementById('interface-language');
interfaceLanguage.addEventListener('change', async () => {
  await update({ language: interfaceLanguage.value });
  interfaceLanguage.value = currentLanguage();
});
document.getElementById('quit-va').addEventListener('click', () => window.va.quit());
function rememberSection() {
  window.va.rememberSettingsView(choiceValue(tabs), Math.max(0, Math.round(window.scrollY)));
}

function showSection(section, scroll = 0) {
  const selected = tabs.querySelectorAll('[data-choice]');
  if (![...selected].some(button => button.dataset.choice === section)) return;
  markChoice(tabs, section);
  for (const button of selected) document.getElementById(button.getAttribute('aria-controls')).hidden = button.dataset.choice !== section;
  window.scrollTo(0, scroll);
  if (section !== 'voice') closeSystemVoices();
  rememberSection();
}
let sectionChanged = false;
onChoice(tabs, section => {
  sectionChanged = true;
  showSection(section);
});
window.addEventListener('scroll', rememberSection, { passive: true });
window.va.onSettingsSection(({ section, scroll }) => {
  sectionChanged = true;
  showSection(section, scroll);
});
choices(theme, themeOptions);
choices(view, viewOptions);
for (const option of view.children) option.disabled = true;
choices(screenInterval, screenIntervals);
choices(speakingStyle, Object.entries(speakingStyles).map(([value, { label }]) => [value, label]));

function render(settings) {
  const languageChanged = settings.language !== currentLanguage();
  setLanguage(settings.language);
  interfaceLanguage.value = currentLanguage();
  interfaceLanguage.disabled = false;
  for (const select of alertRules) {
    select.value = String(settings[select.dataset.setting]);
    select.disabled = false;
  }
  groupMode.value = settings.groupMode;
  groupMode.disabled = false;
  if (lastName !== settings.characterName) {
    lastName = settings.characterName;
    updateWakeGuide();
    nameInput.value = lastName;
  }
  if (lastRolePrompt === undefined || rolePromptInput.value === lastRolePrompt) {
    rolePromptInput.value = settings.rolePrompt;
  }
  lastRolePrompt = settings.rolePrompt;
  rolePromptSave.disabled = rolePromptInput.readOnly;
  document.documentElement.dataset.theme = settings.theme;
  markChoice(theme, settings.theme);
  markChoice(speakingStyle, settings.speakingStyle);
  scale.min = settings.minScale;
  scale.max = settings.maxScale;
  if (committedScale !== settings.scale) previewingScale = false;
  committedScale = settings.scale;
  if (!previewingScale) {
    scale.value = settings.scale;
    value.value = settings.scale + '%';
  }
  markChoice(view, settings.view);
  for (const option of view.children) option.disabled = false;
  clickThrough.checked = settings.clickThrough;
  screenWatch.checked = settings.screenWatch;
  markChoice(screenInterval, settings.screenInterval);
  musicDance.checked = settings.musicDance;
  document.getElementById('privacy').hidden = !settings.nativeSenses;
  if (settings.platform === 'win32') {
    void import('./windows-settings.js').then(module => module.prepareWindowsSettings());
    setText(document.getElementById('settings-shortcut'), 'Ctrl+Alt+V');
    setText(document.getElementById('music-description'), '在本机检测系统播放的音乐，识别到音乐后自动跳舞。开启即允许分析系统播放声音，不保存录音；角色隐藏时暂停。首次使用请在下方准备音乐检测模型。');
    setText(document.getElementById('zipvoice-setup'), '在 Windows 上请准备 Python、sherpa-onnx 和模型。可直接使用 24 kHz 单声道 16 位 PCM WAV，其他参考音频通过 PATH 中的 FFmpeg 转换。');
  }
  scale.disabled = clickThrough.disabled = false;
  musicDance.disabled = !settings.nativeSenses || settings.integrationMode === 'off';
  if (settings.platform === 'win32') musicDance.disabled = !settings.musicDetection || settings.integrationMode === 'off';
  screenWatch.disabled = !settings.screenTarget && !settings.screenWatch;
  setText(screenDestination, settings.screenTarget === 'local'
    ? '由当前选中的本地 Agent 识别截图。使用远端模型时，截图可能发给其模型服务。角色隐藏时暂停。'
    : '选用支持图片的本地 Agent 后可开启。');
  renderSenses(settings.senses);
  if (settings.platform === 'win32' && settings.musicDetectionProblem) setText(musicState, settings.musicDetectionProblem);
  if (settings.model) {
    const model = settings.model;
    const modes = { pmx: 'MMD 骨骼', vrm: 'VRM 人形', clips: '自带动画', static: '静态模型' };
    const mode = modes[model.mode] ?? '';
    setText(modelSummary, () => [model.name, model.format.toUpperCase(), t(mode),
      model.animationCount ? t('{0} 段动画', model.animationCount) : ''].filter(Boolean).join(' · '));
    renderModelReport(model);
    setText(modelStatus, () => [model.checked && t('已通过显示检测'),
      model.textureWarning && t('部分贴图或材质缺失'), model.warning && t(model.warning)].filter(Boolean).join(' · '));
    renderPerformance(settings.performance, model.checked, model);
  }
  if (languageChanged) renderSystemVoices();
}

nameForm.addEventListener('submit', async event => {
  event.preventDefault();
  const button = nameForm.querySelector('button[type=submit]');
  button.disabled = true;
  try {
    render(await window.va.nameCharacter(nameInput.value));
    nameInput.value = lastName;
    setText(nameStatus, '名称已保存。');
  } catch (error) {
    setText(nameStatus, error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
  } finally {
    button.disabled = false;
  }
});

function renderSenses(state) {
  if (!state) return;
  const screenLabels = { off: '已关闭', paused: '角色隐藏，已暂停', analyzing: '视觉 Agent 正在看屏幕…',
    waiting: '等待下一次观察', error: '屏幕观察暂不可用' };
  const musicLabels = { off: '已关闭', paused: '角色隐藏，已暂停', starting: '正在连接系统音频…',
    listening: '正在听系统音频', music: '检测到音乐', error: '系统音频暂不可用' };
  setText(screenState, () => state.screen.detail ? t(state.screen.detail) : state.screen.lastActivity || t(screenLabels[state.screen.state] ?? ''));
  const { lastCapturedAt, nextCaptureAt } = state.screen;
  const time = value => {
    const date = new Date(value);
    return date.toDateString() === new Date().toDateString() ? date.toLocaleTimeString(currentLanguage())
      : date.toLocaleString(currentLanguage(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  };
  setText(screenTiming, () => [lastCapturedAt && t('上次截屏 {0}', time(lastCapturedAt)),
    nextCaptureAt && t('下次截屏 {0}', time(nextCaptureAt))].filter(Boolean).join(' · '));
  setText(musicState, state.music.detail || musicLabels[state.music.state] || '');
}

async function update(change) {
  try {
    render(await window.va.settings(change));
    setText(status, '');
  } catch (error) {
    await window.va.settings().then(render).catch(() => {});
    setText(status, error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
  }
}

window.va.onSettings(render);
document.getElementById('wake-by-name').addEventListener('change', async event => {
  const box = event.target;
  const feedback = document.getElementById('wake-feedback');
  box.disabled = true;
  try {
    renderVoice(await window.va.voiceConfig({ wakeByName: box.checked }));
    setText(feedback, '已保存，请重新开始监听。');
  } catch (error) {
    box.checked = voiceSettings.wakeByName;
    setText(feedback, error.message);
  } finally { box.disabled = false; }
});

const groupMode = document.getElementById('group-mode');
const groupMembers = document.getElementById('group-members');
const groupStop = document.getElementById('group-stop');
let groupRevision = 0;
async function refreshGroup() {
  const revision = ++groupRevision;
  try {
    const { members, active, mode } = await window.va.group('group-status');
    if (revision !== groupRevision) return;
    groupStop.hidden = !active;
    const names = members.map(m => m.name + ' (' + m.id + ')').join(' · ');
    if (mode === 'off') setText(groupMembers, '当前角色不参与群聊或剧场。');
    else if (active?.speaker) setText(groupMembers, '第 {0}/{1} 句 · {2}', active.turn, active.total,
      members.find(m => m.id === active.speaker)?.name ?? active.speaker);
    else if (active) setText(groupMembers, '正在准备多人对白…');
    else if (members.length > 1) setText(groupMembers, '已组队 · {0}', names);
    else setText(groupMembers, '等待其他角色绑定同一个会话。');
  } catch (error) {
    if (revision === groupRevision) setText(groupMembers, error.message);
  }
}
groupMode.onchange = async () => {
  await update({ groupMode: groupMode.value });
  await profiles();
};
groupStop.onclick = async () => {
  try { await window.va.group('group-stop'); await refreshGroup(); }
  catch (error) { setText(groupMembers, error.message); }
};
const profileList = document.getElementById('profile-list');
const profileForm = document.getElementById('profile-form');
const profileSelect = document.getElementById('profile-select');
const profileAvatar = document.getElementById('profile-avatar');
const profileReopen = document.getElementById('profile-reopen');
profileReopen.onclick = () => void profiles('profile-open', profileSelect.value);
window.va.modelLibrary('list').then(models => {
  for (const model of models.filter(m => !m.searchOnly)) {
    const option = new Option('', model.id);
    setText(option, model.remote && !model.downloaded ? '{0}（需下载）' : '{0}', model.label);
    profileAvatar.add(option);
  }
}).catch(error => setText(profileFeedback, error.message));
const profileId = document.getElementById('profile-id');
profileSelect.onchange = () => {
  profileReopen.hidden = !profileSelect.value;
  profileId.disabled = profileId.parentElement.hidden = Boolean(profileSelect.value);
};
const profileRoute = document.getElementById('profile-route');
const profileProvider = document.getElementById('profile-provider');
const profileSession = document.getElementById('profile-session');
const profileDirectory = document.getElementById('profile-directory');
const profileModel = document.getElementById('profile-model');
profileRoute.onchange = profileProvider.onchange = () => {
  const shared = profileRoute.value === 'shared';
  document.getElementById('profile-agent').hidden = shared;
  profileSession.disabled = profileSession.parentElement.hidden = profileRoute.value !== 'resume';
  profileModel.disabled = profileModel.parentElement.hidden = shared || ['custom', 'deepseekharness'].includes(profileProvider.value);
};
profileRoute.onchange();
const groupRefresh = document.getElementById('group-refresh');
const profileFeedback = document.getElementById('profile-feedback');
let managing = false;
let refreshPending = false;
async function profiles(operation, id, agent, avatar) {
  if (managing) {
    if (!operation) refreshPending = true;
    return;
  }
  managing = true;
  const buttons = [groupRefresh, ...profileList.querySelectorAll('button'), profileForm.querySelector('button')];
  for (const button of buttons) button.disabled = true;
  setText(profileFeedback, operation ? '正在更新角色…' : '');
  try {
    if (operation) {
      if (operation.startsWith('group-')) await window.va.group(operation, { id, ...(agent && { agent }), ...(avatar && { avatar }) });
      else await window.va.profile(operation, { id });
      if (operation === 'profile-close') await new Promise(resolve => setTimeout(resolve, 500));
      profileForm.reset();
      profileRoute.onchange();
    }
    const { current, profiles } = await window.va.profile('profile-list');
    const { members, mode } = await window.va.group('group-status');
    const ready = mode !== 'off' && members.some(m => m.id === current);
    const selected = profileSelect.value;
    profileSelect.replaceChildren(profileSelect.options[0]);
    profileForm.hidden = !ready;
    profileList.replaceChildren();
    for (const item of profiles) {
      if (item.id === current) continue;
      const member = members.find(m => m.id === item.id);
      const label = item.name && item.name !== item.id ? item.name + ' (' + item.id + ')' : item.id;
      if (!member) {
        profileSelect.add(new Option(label, item.id));
        continue;
      }
      const row = document.createElement('div');
      row.className = 'row';
      const name = document.createElement('span');
      if (member.agent) setText(name, '{0} · {1} · {2}', label, member.agent.provider,
        member.agent.sessionId || t('首次发言时创建'));
      else setText(name, '{0} · 当前会话', label);
      row.append(name);
      const add = (action, title) => {
        const button = document.createElement('button');
        button.type = 'button';
        setText(button, title);
        button.onclick = () => void profiles(action, item.id);
        row.append(button);
      };
      if (member.host === current) {
        add('group-leave', '移出会话');
        if (member.agent) add('group-join', '跟随当前会话');
      }
      else if (ready) add('group-join', '跟随当前会话');
      if (item.running) {
        add('profile-open', '打开角色设置');
        add('profile-close', '退出角色');
      }
      profileList.append(row);
    }
    if (selected && [...profileSelect.options].some(o => o.value === selected)) profileSelect.value = selected;
    profileSelect.onchange();
    setText(profileFeedback, ready || mode === 'off' ? '' : '请先绑定本地 Agent 会话。');
  } catch (error) {
    setText(profileFeedback, error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
  } finally {
    for (const button of buttons) button.disabled = false;
    managing = false;
    if (refreshPending) {
      refreshPending = false;
      return profiles();
    }
    await refreshGroup();
  }
}
profileForm.onsubmit = event => {
  event.preventDefault();
  const id = profileSelect.value || profileId.value.trim();
  const avatar = profileAvatar.value ? { id: profileAvatar.value } : undefined;
  if (profileRoute.value === 'shared') return void profiles('group-join', id, undefined, avatar);
  void profiles('group-assign', id, {
    provider: profileProvider.value,
    ...(profileRoute.value === 'resume' ? { sessionId: profileSession.value.trim() } : { newSession: true }),
    ...(profileDirectory.value.trim() && { cwd: profileDirectory.value.trim() }),
    ...(!profileModel.disabled && profileModel.value.trim() && { model: profileModel.value.trim() }),
  }, avatar);
};
groupRefresh.onclick = () => void profiles();
window.va.onGroupChanged(refreshGroup);
window.va.onChatRefresh(() => void profiles());
void profiles();
rolePromptForm.addEventListener('submit', async event => {
  event.preventDefault();
  rolePromptInput.readOnly = rolePromptSave.disabled = true;
  try {
    const settings = await window.va.saveRolePrompt(rolePromptInput.value);
    render(settings);
    rolePromptInput.value = settings.rolePrompt;
    setText(rolePromptStatus, 'Prompt 已保存。');
  } catch (error) {
    setText(rolePromptStatus, error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
  } finally {
    rolePromptInput.readOnly = rolePromptSave.disabled = false;
  }
});
window.va.onVoiceChanged(renderVoice);
window.va.onSenses(renderSenses);
scale.addEventListener('input', () => {
  const size = Number(scale.value);
  previewingScale = size !== committedScale;
  value.value = size + '%';
  window.va.previewScale(size);
});
scale.addEventListener('change', () => {
  previewingScale = false;
  void update({ scale: Number(scale.value) });
});
onChoice(view, value => void update({ view: value }));
onChoice(theme, value => void update({ theme: value }));
onChoice(speakingStyle, value => void update({ speakingStyle: value }));
clickThrough.addEventListener('change', () => update({ clickThrough: clickThrough.checked }));
screenWatch.addEventListener('change', () => update({ screenWatch: screenWatch.checked }));
onChoice(screenInterval, value => void update({ screenInterval: Number(value) }));
musicDance.addEventListener('change', () => update({ musicDance: musicDance.checked }));
document.getElementById('privacy').addEventListener('click', async () => {
  const error = await window.va.openCapturePrivacy().catch(error => error.message);
  setText(status, error || '');
});

function renderVoicePanel() {
  markChoice(voiceProvider, voiceSelection);
  systemVoicePicker.hidden = voiceSelection !== 'system';
  if (systemVoicePicker.hidden) closeSystemVoices();
  zipVoiceForm.hidden = voiceSelection !== 'zipvoice';
  for (const form of referenceVoiceForms) form.hidden = voiceSelection !== form.dataset.referenceVoice;
  const active = voiceConfig?.provider;
  activeVoiceProvider.hidden = !active || active === voiceSelection;
  setText(activeVoiceProvider, () => activeVoiceProvider.hidden ? '' :
    t('当前使用 {0}', voiceProvider.querySelector(`[data-choice="${active}"]`).textContent));
}

function updateWakeGuide() {
  const wake = document.getElementById('wake-by-name').checked;
  setText(document.getElementById('wake-guide'), wake
    ? '说「{0}，帮我看看」，或先叫名字，8 秒内再说一句。共用同一会话的角色只需开一个麦克风，叫谁就由谁回答。'
    : '共用同一会话时，只需开一个麦克风。句首点名由对应角色回答，没点名则由监听的角色回答。', lastName);
}

function renderVoice(settings) {
  const wake = document.getElementById('wake-by-name');
  wake.checked = settings.wakeByName;
  wake.disabled = false;
  updateWakeGuide();
  document.getElementById('agent-mic-language-panel').hidden = !settings.agentMicLanguage;
  if (settings.agentMicLanguage) agentMicLanguage.value = settings.agentMicLanguage;
  if (settings.musicDetection) void import('./windows-settings.js').then(module => module.renderWindowsMusic(settings.musicDetection));
  const model = settings.modelVoice;
  const editingModel = voiceScope === 'model';
  const key = editingModel ? JSON.stringify(model.model) : 'global';
  const previous = voiceEditorKey === key ? voiceConfig : undefined;
  const previousRecognition = voiceSettings?.recognition;
  const config = editingModel ? model.voice : settings;
  voiceSettings = settings;
  voiceConfig = config;
  if (voiceEditorKey !== key) {
    voiceEditorKey = key;
    voiceSelection = undefined;
    setText(voiceStatus, '');
    closeSystemVoices();
  }
  markChoice(voiceScopeChoices, voiceScope);
  modelVoiceOptions.hidden = !editingModel;
  setText(modelVoiceSummary, () => model.name + ' · ' + t(model.custom ? '使用专属音色' : '跟随全局默认音色'));
  setText(modelVoiceMode, model.custom ? '跟随全局默认' : '使用专属音色');
  zipVoiceRuntime.hidden = editingModel;
  for (const key of ['python', 'modelDirectory']) zipVoiceForm.elements[key].disabled = editingModel;
  if (config.recognition?.engine === 'sensevoice' && JSON.stringify(config.recognition) !== JSON.stringify(previousRecognition)) {
    void checkRecognitionSetup();
  } else if (config.recognition?.engine === 'system') {
    setText(document.getElementById('speech-recognition-status'), '使用 Windows 系统识别，无需下载 SenseVoice 模型。');
  }
  recognitionForm.hidden = !config.recognition;
  if (config.recognition) {
    if (recognitionForm.elements.language &&
        recognitionForm.elements.language.value === (previousRecognition?.language ?? '')) {
      recognitionForm.elements.language.value = config.recognition.language ?? '';
    }
    for (const [key, value] of Object.entries(config.recognition)) {
      const field = recognitionForm.elements[key];
      if (!previousRecognition || field.value === previousRecognition[key]) field.value = value;
    }
    document.getElementById('speech-recognition-paths').hidden = recognitionForm.elements.engine.value !== 'sensevoice';
  }
  if (Object.hasOwn(config, 'playbackWarning')) {
    if (config.playbackWarning) setText(voiceStatus, config.playbackWarning);
    else if (previous?.playbackWarning) setText(voiceStatus, '');
  }
  voiceSelection ??= config.provider;
  renderVoicePanel();
  const preparation = config.zipvoicePreparation;
  setText(zipVoiceStatus, preparation?.phase === 'loading' ? '正在后台加载 ZipVoice…'
    : preparation?.phase === 'error' ? preparation.message : '');
  for (const [key, value] of Object.entries(config.zipvoice)) {
    const field = zipVoiceForm.elements[key];
    if (field && (!previous || field.value === previous.zipvoice[key])) field.value = value;
  }
  for (const form of referenceVoiceForms) {
    const provider = form.dataset.referenceVoice;
    form.elements.endpoint.disabled = editingModel;
    for (const [key, value] of Object.entries(config[provider])) {
      const field = form.elements[key];
      if (field && (!previous || field.value === previous[provider][key])) field.value = value;
    }
  }
  renderSystemVoices();
}

agentMicLanguage.addEventListener('change', async () => {
  const feedback = document.getElementById('agent-mic-language-status');
  agentMicLanguage.disabled = true;
  try {
    renderVoice(await window.va.voiceConfig({ agentMicLanguage: agentMicLanguage.value }));
    setText(feedback, '已保存麦克风识别语言。');
  } catch (error) {
    agentMicLanguage.value = voiceSettings.agentMicLanguage;
    setText(feedback, error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
  } finally {
    agentMicLanguage.disabled = false;
  }
});

const localVoiceNames = { Tingting: '婷婷', Meijia: '美佳', Sinji: '善怡' };
const systemDefault = '跟随系统朗读音色';

function systemVoiceLabel(name) {
  return (currentLanguage() === 'zh-CN' && Object.hasOwn(localVoiceNames, name) ? localVoiceNames[name] + ' · ' + name : name) || t(systemDefault);
}

function systemVoiceLanguage(language) {
  try { return languageNames[currentLanguage()].of(language) ?? language; }
  catch { return language; }
}

function renderSystemVoices() {
  const selected = voiceConfig?.systemVoice ?? '';
  systemVoiceCurrent.textContent = systemVoiceLabel(selected);
  systemVoiceCurrent.title = systemVoiceCurrent.textContent;
  if (systemVoiceMenu.hidden) return;
  const query = systemVoiceQuery.value.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  const matches = (...terms) => query.every(word => terms.some(term => term?.toLowerCase().includes(word)));
  const filtered = (installedVoices ?? []).filter(({ name, language }) =>
    matches(systemVoiceLabel(name), language, systemVoiceLanguage(language)));
  const priority = voice => voice.name === selected ? 0 : voice.language.startsWith('zh-') ? 1 : 2;
  filtered.sort((a, b) => priority(a) - priority(b));
  const options = filtered.map(({ name, language }) =>
    [name, name.includes(' (') ? name : systemVoiceLabel(name) + ' · ' + systemVoiceLanguage(language)]);
  if (matches(systemDefault, t(systemDefault))) options.splice(options[0]?.[0] === selected ? 1 : 0, 0, ['', systemDefault]);
  const optionsKey = JSON.stringify(options);
  if (voiceOptionsKey !== optionsKey) {
    const focused = systemVoiceChoices.contains(document.activeElement) ? document.activeElement.dataset.choice : undefined;
    systemVoiceChoices.replaceChildren();
    choices(systemVoiceChoices, options);
    voiceOptionsKey = optionsKey;
    if (focused !== undefined) {
      const option = [...systemVoiceChoices.children].find(button => button.dataset.choice === focused);
      (option ?? systemVoiceQuery).focus();
    }
  }
  markChoice(systemVoiceChoices, selected);
  const hasVoices = Boolean(installedVoices?.length);
  if (systemVoiceRefresh.disabled) {
    setText(systemVoiceResults, hasVoices ? '正在后台更新音色…' : '正在读取本机音色…');
  } else if (voiceListError) {
    setText(systemVoiceResults, () => t(voiceListError) + (hasVoices ? ' ' + t('已保留上次读取的音色。') : ''));
  } else {
    setText(systemVoiceResults, options.length ? '' : '没有找到匹配的音色。');
  }
}

async function refreshSystemVoices() {
  systemVoiceRefresh.disabled = true;
  renderSystemVoices();
  try {
    if (!installedVoices) {
      installedVoices = await window.va.cachedSystemVoices().catch(() => []);
      renderSystemVoices();
    }
    installedVoices = await window.va.systemVoices();
    voiceListError = '';
  } catch (error) {
    voiceListError = error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  } finally {
    systemVoiceRefresh.disabled = false;
    renderSystemVoices();
  }
}

function openSystemVoices() {
  if (!systemVoiceMenu.hidden) return;
  systemVoiceMenu.hidden = false;
  if (!installedVoices && !systemVoiceRefresh.disabled) void refreshSystemVoices();
  else renderSystemVoices();
}
systemVoiceQuery.addEventListener('focus', openSystemVoices);
systemVoiceQuery.addEventListener('click', openSystemVoices);
systemVoiceQuery.addEventListener('input', () => {
  if (systemVoiceMenu.hidden) openSystemVoices();
  else renderSystemVoices();
});
systemVoiceRefresh.addEventListener('click', () => {
  systemVoiceMenu.hidden = false;
  void refreshSystemVoices();
});
function closeSystemVoices() {
  systemVoiceMenu.hidden = true;
  systemVoiceQuery.value = '';
}
document.addEventListener('pointerdown', event => {
  if (!systemVoiceMenu.hidden && !systemVoicePicker.contains(event.target)) closeSystemVoices();
});
systemVoicePicker.addEventListener('focusout', event => {
  if (event.relatedTarget && !systemVoicePicker.contains(event.relatedTarget)) closeSystemVoices();
});
systemVoicePicker.addEventListener('keydown', event => {
  if (event.isComposing) return;
  if (event.target === systemVoiceQuery && event.key === 'ArrowDown') openSystemVoices();
  if (systemVoiceMenu.hidden) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    systemVoiceQuery.focus();
    closeSystemVoices();
    return;
  }
  const options = [...systemVoiceChoices.querySelectorAll('button')];
  if (event.target === systemVoiceQuery && event.key === 'Enter' && options.length === 1) {
    event.preventDefault();
    options[0].click();
    return;
  }
  const index = options.indexOf(event.target);
  if (event.key === 'ArrowDown' && (index >= 0 || event.target === systemVoiceQuery)) {
    event.preventDefault();
    options[Math.min(index + 1, options.length - 1)]?.focus();
  } else if (event.key === 'ArrowUp' && index >= 0) {
    event.preventDefault();
    (options[index - 1] ?? systemVoiceQuery).focus();
  }
});
systemVoiceChoices.addEventListener('click', event => {
  const option = event.target.closest('button[data-choice]');
  if (!option) return;
  const value = option.dataset.choice;
  systemVoiceQuery.focus();
  closeSystemVoices();
  if (value !== voiceConfig?.systemVoice || (voiceScope === 'model' && !voiceSettings.modelVoice.custom)) {
    void updateVoice({ provider: 'system', systemVoice: value });
  }
});

async function updateVoice(change) {
  const request = ++voiceRequest;
  const editor = voiceEditorKey;
  const model = voiceScope === 'model' && change !== undefined ? voiceSettings.modelVoice.model : undefined;
  try {
    const config = model ? await window.va.modelVoiceConfig({ model, voice: change }) : await window.va.voiceConfig(change);
    if (config.recognition) (await import('./windows-settings.js')).prepareWindowsRecognition(config.recognition);
    if (request === voiceRequest) {
      renderVoice(config);
      if (voiceEditorKey === editor && change !== undefined) {
        setText(voiceStatus, model ? (change === null ? '已跟随全局默认音色。' : '已保存当前角色的专属音色。')
          : { zipvoice: '已保存 ZipVoice 配置。',
            'gpt-sovits': '已保存 GPT-SoVITS 配置，可点击试听检查连接。',
            cosyvoice2: '已保存 CosyVoice2 配置，可点击试听检查连接。' }[change?.provider] ?? '');
      }
    }
    return true;
  } catch (error) {
    if (request === voiceRequest && voiceEditorKey === editor) {
      setText(voiceStatus, error.message.replace(/^Error invoking remote method '[^']+': Error: /, ''));
    }
    return false;
  }
}

onChoice(voiceScopeChoices, value => {
  if (!voiceSettings || value === voiceScope) return;
  voiceScope = value;
  renderVoice(voiceSettings);
});
modelVoiceMode.addEventListener('click', async () => {
  const editor = voiceEditorKey;
  modelVoiceMode.disabled = true;
  try {
    if (await updateVoice(voiceSettings.modelVoice.custom ? null : {}) && editor === voiceEditorKey) {
      voiceSelection = voiceConfig.provider;
      renderVoicePanel();
    }
  } finally { modelVoiceMode.disabled = false; }
});

onChoice(voiceProvider, value => {
  voiceSelection = value;
  renderVoicePanel();
  setText(voiceStatus, '');
  if (value === 'system') void updateVoice({ provider: 'system' });
});
async function chooseReference(form) {
  const editor = voiceEditorKey;
  try {
    const path = await window.va.chooseVoiceReference();
    if (path && editor === voiceEditorKey) {
      form.elements.referenceAudio.value = path;
      form.elements.referenceAudio.focus();
    }
  } catch (error) {
    if (editor === voiceEditorKey) setText(voiceStatus, error.message);
  }
}
document.getElementById('choose-voice-reference').addEventListener('click', () => chooseReference(zipVoiceForm));
function referenceVoiceFieldsOf(form) {
  return Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
}

for (const form of referenceVoiceForms) {
  form.querySelector('[data-select-reference]').addEventListener('click', () => chooseReference(form));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const provider = form.dataset.referenceVoice;
    const settings = referenceVoiceFieldsOf(form);
    const save = form.querySelector('button[type=submit]');
    save.disabled = true;
    try {
      await updateVoice({ provider, [provider]: settings });
    } finally { save.disabled = false; }
  });
}
zipVoiceForm.addEventListener('submit', async event => {
  event.preventDefault();
  const zipvoice = Object.fromEntries([...new FormData(zipVoiceForm)].map(([key, text]) => [key, text.trim()]));
  const save = zipVoiceForm.querySelector('button[type=submit]');
  save.disabled = true;
  setText(voiceStatus, '正在检查参考录音…');
  try {
    await updateVoice({ provider: 'zipvoice', zipvoice });
  } finally { save.disabled = false; }
});
listen.addEventListener('click', async () => {
  const editor = voiceEditorKey;
  const form = voiceSelection === 'zipvoice' ? zipVoiceForm
    : referenceVoiceForms.find(form => form.dataset.referenceVoice === voiceSelection);
  const reference = form && { provider: voiceSelection, settings: referenceVoiceFieldsOf(form) };
  listen.disabled = true;
  setText(voiceStatus, '正在试听…');
  try {
    const preview = await window.va.previewVoice(voiceScope, reference);
    if (editor === voiceEditorKey) setText(voiceStatus, preview.voiceWarning || '试听完成。');
  } catch (error) {
    if (editor === voiceEditorKey) setText(voiceStatus, error.message);
  } finally {
    listen.disabled = false;
  }
});
document.getElementById('voice-config').addEventListener('click', async () => {
  const error = await window.va.openVoiceConfig().catch(error => error.message);
  setText(voiceStatus, error || '');
});

async function prepareSystemCaptions() {
  const initial = await window.va.systemCaptions();
  if (initial.platform === 'win32') return (await import('./windows-settings.js')).prepareWindowsSystemCaptions(initial);
  if (initial.platform !== 'darwin') return;
  const element = name => document.getElementById('system-captions-' + name);
  const source = element('language');
  const target = element('target');
  const toggle = element('enabled');
  const status = element('status');
  const privacy = element('privacy');
  element('panel').hidden = false;
  if (!initial.supported) {
    setText(status, '系统音频字幕需要 macOS 26 或更新版本。');
    source.closest('.row').hidden = toggle.closest('.row').hidden = true;
    return;
  }
  const noTranslation = new Option('', '');
  setText(noTranslation, '关闭翻译');
  target.append(noTranslation);
  for (const language of initial.languages) {
    for (const select of [source, target]) {
      const option = new Option('', language);
      setText(option, () => systemVoiceLanguage(language));
      select.append(option);
    }
  }
  source.value = initial.language ?? initial.languages[0];
  target.value = initial.translateTo ?? '';
  function updateTranslationChoices() {
    if (target.value === source.value) target.value = '';
    for (const option of target.options) option.disabled = option.value === source.value;
  }
  updateTranslationChoices();
  source.addEventListener('change', updateTranslationChoices);

  let state = initial;
  let pending = false;
  function render(next) {
    state = next;
    const running = state.phase !== 'idle';
    if (running) {
      source.value = state.language;
      target.value = state.translateTo ?? '';
      updateTranslationChoices();
    }
    toggle.checked = running;
    toggle.disabled = pending;
    source.disabled = target.disabled = pending || running;
    setText(status, state.message);
    setText(element('translation-status'), state.translationStatus || '');
    element('text').textContent = state.text;
    element('text').hidden = !state.text;
    setText(element('translation'), state.translation ? '译文：{0}' : '', state.translation);
    element('translation').hidden = !state.translation;
  }
  const message = error => error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  toggle.addEventListener('change', async () => {
    const enabled = toggle.checked;
    pending = true;
    toggle.disabled = source.disabled = target.disabled = true;
    const before = state;
    let failure;
    try {
      const next = await window.va.systemCaptions({ enabled, language: source.value, translateTo: target.value });
      if (state === before) state = next;
    } catch (error) {
      failure = message(error);
    } finally {
      pending = false;
      render(state);
      if (failure) setText(status, failure);
    }
  });
  privacy.addEventListener('click', async () => {
    try { await window.va.openCapturePrivacy(); }
    catch (error) { setText(status, message(error)); }
  });
  window.va.onSystemCaptions(render);
  render(initial);
}

void prepareSystemCaptions().catch(console.error);
await update();
await updateVoice();
const savedView = await window.va.initialSettingsSection();
if (!sectionChanged) showSection(savedView.section, savedView.scroll);

async function checkRecognitionSetup() {
  const revision = ++recognitionCheck;
  const feedback = document.getElementById('speech-recognition-status');
  try {
    const result = await window.va.recognitionStatus();
    if (revision !== recognitionCheck || voiceConfig?.recognition?.engine !== 'sensevoice') return;
    setText(feedback, () => result.ready ? t('SenseVoice 环境和模型已就绪。')
      : t(result.message) + '\n' + t('安装命令（在 VA 仓库根目录运行）：{0}', result.setup.command));
  } catch (error) { if (revision === recognitionCheck) setText(feedback, error.message); }
}
recognitionForm.elements.engine.addEventListener('change', () => {
  document.getElementById('speech-recognition-paths').hidden = recognitionForm.elements.engine.value !== 'sensevoice';
});
recognitionForm.addEventListener('submit', async event => {
  event.preventDefault();
  const button = recognitionForm.querySelector('button');
  const feedback = document.getElementById('speech-recognition-status');
  button.disabled = true;
  try {
    const recognition = Object.fromEntries(['engine', 'python', 'modelDirectory'].map(key => [key, recognitionForm.elements[key].value]));
    if (voiceSettings?.recognition && recognitionForm.elements.language) recognition.language = recognitionForm.elements.language.value;
    renderVoice(await window.va.voiceConfig({ recognition }));
    setText(feedback, '已保存，智能体语音输入和豆包字幕共用此引擎。');
  } catch (error) { setText(feedback, error.message); }
  finally { button.disabled = false; }
});

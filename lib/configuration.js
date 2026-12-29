import { z } from 'zod/v4';
import { ControlError, profilePattern } from './control.js';
import { modes } from '../desktop/integration.js';
import { macAgentMicLanguages } from '../desktop/preferences.js';
import { performanceId } from '../desktop/actions.js';
import { desktopPatch, rolePromptLimit } from '../desktop/config.js';
import { deepSeekSessionId } from '../desktop/deepseek-sessions.js';
import { referenceVoiceServices, validVoiceEndpoint } from './reference-voice.js';

const text = max => z.string().max(max).regex(/^[^\0]*$/u);
const path = text(4096).refine(value => value.trim().length > 0, '请选择本机文件或目录');
const modelId = text(200).min(1);
const modelSelection = z.union([z.object({ id: modelId }).strict(), z.object({ path }).strict()]);
const voiceProvider = z.enum(['system', 'zipvoice', ...Object.keys(referenceVoiceServices)]);
const referenceVoice = z.object({ referenceAudio: text(4096), referenceText: text(1000) }).strict().partial();
const referenceService = referenceVoice.extend({
  endpoint: text(2048).trim().refine(validVoiceEndpoint, '请输入 HTTP 或 HTTPS 服务地址'),
}).partial();
const zipVoiceSettings = referenceVoice.extend({ python: text(4096), modelDirectory: text(4096) }).partial();
export const referenceVoicePreview = z.union([
  z.object({ provider: z.enum(Object.keys(referenceVoiceServices)), settings: referenceService }).strict(),
  z.object({ provider: z.literal('zipvoice'), settings: zipVoiceSettings }).strict(),
]);
export const systemCaptionLanguages = ['zh-CN', 'en-US', 'ja-JP', 'ko-KR', 'fr-FR', 'de-DE', 'es-ES'];
export const modelVoiceSettings = z.object({ provider: voiceProvider, systemVoice: text(160),
  zipvoice: referenceVoice, 'gpt-sovits': referenceVoice, cosyvoice2: referenceVoice }).strict().partial();
const name = text(40).trim().min(1).regex(/^[^\p{Cc}]+$/u);
const line = text(300).trim().min(1);
const entries = z.record(z.string().regex(performanceId), z.record(z.string(), z.unknown()).nullable());
const provider = z.enum(['', 'codex', 'claude', 'deepseekharness', 'omp', 'antigravity', 'custom']);
const executable = z.object({ command: text(4096), model: text(200) }).strict().partial();
const localAgent = z.object({
  provider, cwd: text(4096), speakReplies: z.boolean(), replyNarration: z.enum(['brief', 'full']),
  codex: executable, claude: executable, deepseekharness: executable, omp: executable, antigravity: executable,
  custom: z.object({ command: text(4096), args: z.array(text(4096)).max(50) }).strict().partial(),
}).strict().partial();
const avatarId = text(24).trim().regex(profilePattern);
export const groupAssignment = z.object({
  provider: provider.exclude(['']), sessionId: text(160).trim().min(1).optional(),
  newSession: z.boolean().optional(), cwd: text(4096).optional(), model: text(200).trim().min(1).optional(),
}).strict().refine(a => Boolean(a.sessionId) !== Boolean(a.newSession), '请填写已有会话 ID 或选择新建子会话。');
const route = z.object({ target: text(240), speakReplies: z.boolean() }).strict().partial();
const section = (description, schema, example) => ({ description, schema, example });
const sections = {
  desktop: section('界面语言、桌面主题、视角、缩放、窗口位置、鼠标、屏幕、音乐、Agent 工作状态提示（showAgentActivity）、会话播报开关（quietInMeetings 开会静音、quietWhileFocused 打字时静音、announceWaiting 等待确认提醒、outcomeFirst 要求首句写结果）、同会话互动（groupMode 可选 auto、group、theater、off）。窗口位置为 null 时恢复主屏幕默认位置', desktopPatch, { language: 'en', theme: 'sakura', speakingStyle: 'lively', scale: 58, view: 'portrait',
    clickThrough: false, screenWatch: false, screenInterval: 30, musicDance: false, windowPosition: { x: 100, y: 200 } }),
  character: section('角色名、人设及动作默认对白', z.object({
    name, prompt: text(rolePromptLimit).trim().min(1),
    dialogue: z.record(z.string().regex(performanceId), z.union([line, z.array(line).min(1).max(12), z.null()])),
  }).strict().partial(), { name: '小雪', prompt: '用自然中文回应。', dialogue: { wave: ['你好，我是{{name}}。'] } }),
  actions: section('按编号合并动作和表情。值为 null 时移除覆盖' + (process.platform === 'win32'
    ? '；parameters 配置完整动作、关节曲线、手势和脚步约束，嵌套字段按需合并。get 返回有效参数；修改后立即用于后续播放' : ''), z.object({
    actions: entries, expressions: entries,
  }).strict().partial(), { actions: { wave: { seconds: 3 }, 'small-bow': { label: '轻轻鞠躬', motion: 'bow', seconds: 2 } } }),
  voice: section('朗读音色、参考录音、合成服务地址和角色名唤醒（wakeByName）' + (process.platform === 'win32' ? '；recognition 是智能体麦克风和豆包字幕共用的识别设置，musicDetection 是音乐分类模型设置。保存后分别用 voice-recognition-status、music-detection-status 检查是否需要下载模型（均不采音）'
    : '；在 macOS 上可用 agentMicLanguage 单独设置 Agent 麦克风的识别语言'), z.object({
    wakeByName: z.boolean(),
    ...(process.platform === 'darwin' && { agentMicLanguage: z.enum(macAgentMicLanguages) }),
    ...(process.platform === 'win32' ? { recognition: z.object({ engine: z.enum(['system', 'sensevoice']),
      python: text(4096), modelDirectory: text(4096), language: z.enum(['', ...systemCaptionLanguages]) }).strict().partial(),
      musicDetection: z.object({ python: text(4096), modelDirectory: text(4096) }).strict().partial(),
    } : {}),
    provider: voiceProvider, systemVoice: text(160),
    'gpt-sovits': referenceService,
    cosyvoice2: referenceService,
    zipvoice: zipVoiceSettings,
  }).strict().partial(), { provider: 'system',
    ...(process.platform === 'win32' ? { recognition: { engine: 'system', python: '', modelDirectory: '' } } : {}) }),
  'model-voice': section('设置角色专属朗读音色。省略 model 时使用当前角色，voice 为 null 时跟随全局默认',
    z.object({ model: modelSelection.optional(), voice: modelVoiceSettings.nullable() }).strict(),
    { model: { id: 'va-cover' }, voice: { provider: 'system', systemVoice: '' } }),
  agent: section('Agent 接入、机器人频道和字幕选项。读取时 groupHost 表示受主角色调度，groupAgent 是独立子会话，只能通过 group-assign / group-join / group-leave 调整', z.object({
    mode: z.enum(modes), prompt: text(rolePromptLimit), localAgent,
    doubaoClient: z.object({ autoActions: z.boolean(), listenForActions: z.boolean(),
      ...(process.platform === 'win32' ? { audioSource: z.enum(['doubao', 'system']) } : {}),
    }).strict().partial(),
    channels: z.object({
      astrbot: route, openclaw: route.extend({ channel: text(100).optional(), accountId: text(160).optional(), sessionKey: text(240).optional() }),
    }).strict().partial(),
  }).strict().partial(), { mode: 'local', localAgent: { provider: 'codex' } }),
  model: section('当前模型路径，null 恢复封面角色', z.object({
    path: path.nullable(), id: modelId,
  }).strict().partial().refine(value => Object.keys(value).length === 1, '请选择一个模型路径或模型库编号'), { path: null }),
};

const operations = {
  ...(process.platform === 'win32' ? {
    'voice-recognition-status': section('检查共用语音识别引擎、Python 依赖和模型（不采音）。返回 ready、missing 和 setup 安装命令；未就绪时先提醒用户下载安装，再开启智能体麦克风或字幕', z.undefined()),
    'music-detection-status': section('检查 Windows 音乐检测模型，不采音。返回 ready、missing 和 setup 安装命令；未就绪时先下载安装', z.undefined()),
  } : {}),
  'group-status': section('查看主会话下的共享角色和独立子会话角色、互动模式和进度。details 可返回人设、动作和表情',
    z.object({ details: z.boolean().optional() }).strict().optional(), {}),
  'group-stop': section('结束本轮同会话互动，丢弃未播放的台词', z.undefined()),
  'group-chat': section('请求当前绑定的 Agent 生成群聊或短剧。已在该会话中的 Agent 请直接用 group-play', z.object({
    mode: z.enum(['group', 'theater']), message: text(2000).trim().min(1), speak: z.boolean().optional(),
  }).strict(), { mode: 'group', message: '你们想去哪里旅行？' }),
  'group-play': section('按角色编号表演。点名 solo 1 句，群聊 group 2–6 句，剧场 theater 2–12 句。无需再次调用 Agent', z.object({
    mode: z.enum(['solo', 'group', 'theater']), speak: z.boolean().optional(),
    turns: z.array(z.object({ role: text(40).trim().min(1), text: text(300).trim().min(1),
      action: z.string().regex(performanceId).optional(), expression: z.string().regex(performanceId).optional() }).strict()).min(1).max(12),
  }).strict().refine(({ mode, turns }) => mode === 'solo' ? turns.length === 1 :
    turns.length >= 2 && (mode !== 'group' || turns.length <= 6)), { mode: 'theater', turns: [{ role: 'default', text: '谁在那里？' }, { role: 'luna', text: '是我！', action: 'wave' }] }),
  'group-assign': section('主角色打开指定 VA 并分配独立 Agent。传 sessionId 续接，或 newSession 为 true 在首次发言时创建。model 是 Agent 模型名，avatar.id 或 avatar.path 可同时指定 3D 模型',
    z.object({ id: avatarId, agent: groupAssignment, avatar: modelSelection.optional() }).strict(),
    { id: 'luna', agent: { provider: 'claude', newSession: true } }),
  'group-direct': section('从主会话依次下发发言任务。独立角色传 instruction，由子会话生成回复；共享角色传 text。默认朗读',
    z.object({ speak: z.boolean().optional(), orders: z.array(z.union([
      z.object({ role: avatarId, instruction: text(1800).trim().min(1) }).strict(),
      z.object({ role: avatarId, text: line }).strict(),
    ])).min(1).max(12) }).strict(), { orders: [{ role: 'luna', instruction: '用一句话介绍自己' }] }),
  'group-join': section('打开角色并让它跟随当前角色的会话。原有独立接入将关闭，保留历史', z.object({ id: avatarId, avatar: modelSelection.optional() }).strict(), { id: '小雪' }),
  'group-leave': section('让指定角色退出当前共享会话，保留模型和历史', z.object({ id: avatarId }).strict(), { id: '小雪' }),
  'profile-list': section('列出各桌面角色实例及运行状态', z.undefined()),
  'profile-open': section('打开角色。settings 为 false 时按原配置启动且不弹出设置。加入当前会话请用 group-join', z.object({ id: avatarId, settings: z.boolean().optional() }).strict(), { id: '小雪' }),
  'profile-close': section('关闭另一角色，保留配置和绑定', z.object({ id: avatarId }).strict(), { id: '小雪' }),
  'model-library': section('列出封面角色和 AI 娘的模型及编号', z.undefined()),
  'model-import': section('检测并导入模型包目录', z.object({ path }).strict(), { path: '/path/to/models' }),
  'model-check': section('检测一个模型文件', z.object({ path }).strict(), { path: '/path/to/avatar.vrm' }),
  'model-preview': section('在 VA 设置的模型库打开可旋转的 3D 预览，接受模型编号或本机文件路径',
    modelSelection, { id: 'va-cover' }),
  'voice-preview': section('按桌面界面语言试听当前角色或全局默认音色',
    z.object({ scope: z.enum(['model', 'global']) }).strict().optional(), { scope: 'model' }),
  'system-voices': section('列出已安装且可用于朗读的本机音色', z.undefined()),
  'actions-reload': section('从配置文件重新加载动作和表情', z.undefined()),
  'chat-bind': section('绑定本地 Agent 会话，或用 current 绑定豆包当前对话', z.object({ id: text(160).nullable() }).strict(), { id: 'current' }),
  'chat-bind-current': section('绑定当前 Codex 或 DeepSeek Harness 会话。绑定确认只显示在聊天里',
    z.object({ provider: z.enum(['codex', 'deepseekharness']).optional(), id: text(160).min(1).optional() }).strict()
      .refine(({ id, provider }) => id === undefined || (provider === 'deepseekharness' ? deepSeekSessionId(id)
        : /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)), { path: ['id'], message: '会话 ID 与提供方不匹配' })
      .optional(), {}),
  doctor: section('检查当前接入、会话、权限和语音状态，查看最近一次交互阶段。不采集音频或发送消息。', z.undefined()),
  'agent-voice-status': section('查询本地 Agent 麦克风监听状态、canInterrupt（能否插话）和 interrupting（正在处理插话）', z.undefined()),
  'agent-voice-start': section('启动麦克风监听，将识别的文字发给当前绑定的本地 Agent', z.undefined()),
  'agent-voice-stop': section('停止本地 Agent 麦克风监听', z.undefined()),
  'deepseek-install-role': section('为已绑定的 DeepSeek Harness 会话安装 VA 角色能力', z.undefined()),
  'doubao-client-open': section('打开本机豆包客户端', z.undefined()),
  'doubao-client-read': section('从已绑定的豆包对话读取最新回复并展示在 VA', z.undefined()),
  'doubao-unbind': section('解除本机豆包会话绑定', z.undefined()),
  'doubao-context': section('向已绑定的豆包对话发送角色能力说明', z.undefined()),
  'doubao-voice-prompt': section('查看豆包通话用的口语提示词', z.undefined()),
  'doubao-voice-context': section('向已绑定的豆包对话发送通话用的口语提示词', z.undefined()),
  'doubao-caption-start': section('开始豆包客户端通话字幕', z.object({ autoActions: z.boolean().optional(), listen: z.boolean().optional(),
    ...(process.platform === 'win32' ? { systemOutput: z.boolean().optional(), audioSource: z.enum(['doubao', 'system']).optional() } : {}),
  }).strict().optional(), {}),
  'doubao-caption-stop': section('停止豆包客户端通话字幕', z.undefined()),
  'system-captions-status': section(process.platform === 'win32' ? '查看 Windows 系统音频字幕、识别语言和运行状态，不开启采音' : '查看 macOS 系统音频字幕是否支持、运行状态、语言选项及最新字幕，不开启采音', z.undefined()),
  'system-captions-start': section(process.platform === 'win32' ? '按用户要求在本机转写默认扬声器的全部播放声音，不保存录音。Windows 暂不支持翻译，translateTo 必须留空' : '按用户要求转写 macOS 系统播放声音。指定识别语言和可选的翻译语言，省略翻译语言时仅显示原文',
    z.object({ language: z.enum(systemCaptionLanguages), translateTo: z.enum(['', ...systemCaptionLanguages]).default('') }).strict()
      .refine(value => value.language !== value.translateTo, { path: ['translateTo'], message: '请选择与识别语言不同的翻译语言' }),
    { language: 'en-US', translateTo: process.platform === 'win32' ? '' : 'zh-CN' }),
  'system-captions-stop': section(process.platform === 'win32' ? '停止 Windows 系统音频字幕并释放采集' : '停止 macOS 系统音频字幕并清空字幕', z.undefined()),
  'chat-sessions': section('查询本地 Agent 会话记录、监听绑定和当前发送目标', z.undefined()),
  'chat-open-session': section('打开已记录的会话。Antigravity 仅打开终端，可另用 chat-restore-session 验证并绑定',
    z.object({ ref: text(240).min(1), bind: z.boolean().optional() }).strict(), { ref: '绑定记录的 ref', bind: true }),
  'chat-restore-session': section('从记录恢复之前绑定的 Agent、目录和会话',
    z.object({ ref: text(240).min(1) }).strict(), { ref: '绑定记录的 ref' }),
  'chat-unbind-session': section('解除某条记录的本地 Agent 会话绑定',
    z.object({ ref: text(240).min(1) }).strict(), { ref: '绑定记录的 ref' }),
  'chat-clear-sessions': section('移除一条或某个本地 Agent 的全部 VA 绑定记录，并解除相关绑定',
    z.union([z.object({ ref: text(240).min(1) }).strict(),
      z.object({ provider: provider.exclude(['']) }).strict()]), { ref: '绑定记录的 ref' }),
  'chat-sync-role': section('把当前角色 Prompt 同步到指定的 Codex 会话',
    z.object({ ref: text(240).min(1) }).strict(), { ref: '绑定记录的 ref' }),
  'chat-create-session': section('打开所选本地 Agent 的新会话。可提供 message 由 VA 发送首条消息并绑定',
    z.object({ message: text(2200).min(1).optional() }).strict().optional(), {}),
  'permissions-status': section('查询 VA 的 macOS 录屏、麦克风和辅助功能权限状态', z.undefined()),
  'permissions-open': section('打开对应的 macOS 隐私设置页面',
    z.object({ kind: z.enum(['screen', 'microphone', 'camera', 'accessibility']) }).strict(), { kind: 'screen' }),
};

export const groupOperations = Object.entries(operations).filter(([key]) =>
  key.startsWith('group-') || key.startsWith('profile-'));

export function configCatalog({ section, operation } = {}) {
  if ((section !== undefined && !Object.hasOwn(sections, section)) ||
      (operation !== undefined && !Object.hasOwn(operations, operation)))
    throw new ControlError('CONFIG_COMMAND', '未知的配置组或操作。');
  const entriesFor = source => Object.fromEntries(Object.entries(source).map(([key, { description, schema, example }]) =>
    [key, { description, ...(example !== undefined && { example, input: z.toJSONSchema(schema, { unrepresentable: 'any' }) }) }]));
  return {
    sections: entriesFor(section ? { [section]: sections[section] } : operation ? {} : sections),
    operations: entriesFor(operation ? { [operation]: operations[operation] } : section ? {} : operations),
  };
}

export const maxConfigBytes = 512 * 1024;

export function parseConfigCommand({ operation, target, value }) {
  const catalog = operation === 'run' ? operations : sections;
  if (!['get', 'set', 'run'].includes(operation) || typeof target !== 'string' || !Object.hasOwn(catalog, target)) {
    throw new ControlError('CONFIG_COMMAND', '请用 va config list 查看配置项和操作。');
  }
  const schema = operation === 'get' ? z.undefined() : catalog[target].schema;
  if (schema instanceof z.ZodUndefined && operation === 'run' && value?.constructor === Object && !Object.keys(value).length)
    value = undefined;
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue.path.join('.') || target;
    throw new ControlError('CONFIG_VALUE', '配置字段无效：' + where.slice(0, 200));
  }
  return { operation, target, value: result.data };
}

export function mergeConfigEntries(current = {}, patch = {}) {
  const entries = new Map(Object.entries(current));
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) entries.delete(key);
    else entries.set(key, { ...entries.get(key), ...value });
  }
  return Object.fromEntries(entries);
}

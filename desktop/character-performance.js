import { ControlError } from '../lib/control.js';
import { actionCategories, danceActions, performanceId } from './actions.js';
import { defaultRoleBackground } from './config.js';
import { danceIntent } from './dance-intent.js';
import { translate } from './i18n.js';
import { defaultLanguage } from './preferences.js';
import { responseLanguage } from './prompt-language.js';

const actionWords = {
  wave: ['挥挥手', '打个招呼'], nod: ['点点头'], bow: ['鞠个躬'], laugh: ['哈哈大笑', '笑'],
  pose: ['摆个姿势', '摆个造型'], pet: ['摸摸头', '摸头', '被摸摸'],
  happy: ['开心一下', '庆祝一下'], angry: ['生个气', '假装生气'], sad: ['难过一下', '伤心一下'],
  kiss: ['给我一个飞吻', '送个飞吻', '比个飞吻'], idle: ['休息一下'],
  'talk-natural': ['自然聊天'], 'talk-lively': ['活泼说话'], 'talk-thoughtful': ['思考着说', '思考式交谈'],
};
const expressionWords = { smile: ['笑一个', '笑一笑'], surprised: ['露出惊讶表情'], neutral: ['恢复平静'] };
const quotes = /[“”「」『』"'‘’`]/u;
const normalize = value => value.normalize('NFKC').trim().toLowerCase();
const fillName = (text, name) => text?.replaceAll('{{name}}', () => name);

const roleTools = [
  '用 CLI 操作桌面角色',
  '能在 VA 所在的电脑执行命令时，先用 `va actions --supported --json` 确认可用动作和表情。按用户请求挑选实际支持的编号。在项目目录也可以用 `./bin/va.js` 运行相同命令。',
  '- 用 `va act wave` 挥手、`va act pose-heart` 比心、`va act kiss` 飞吻。',
  '- 用 `va act dance-side` 跳侧步摇摆、`va act dance-sway` 跳摆胯律动，其他舞步见当前模型的可用清单。',
  '- 用 `va act wave --expression smile` 同时挥手和微笑。',
  '- 用 `va express smile` 换表情。对话台词写进最终回复正文。',
  '- 用 `va stop` 停止当前动作，用 `va selfie --out /tmp/va-selfie.png --action pose-heart --expression smile --json` 比心自拍。',
  '- 用户明确要求使用实体摄像头时，用 `va camera --out /tmp/va-camera.jpg` 拍一张照片，或用 `va camera --ask "照片里有什么？"` 发起照片问答。',
  '执行成功后直接回应用户，避免通过回复重复触发同一个动作。',
];
const shippedRoleLines = [defaultRoleBackground, ...roleTools,
  '- 用 `va express smile` 换表情，用 `va say "你好呀！"` 朗读。',
  '- 动作静默播放。用 `va say "你好呀！"` 单独朗读，动作和朗读可以同时进行。',
  '用户明确要求使用实体摄像头时，用 `va camera --out ./va-camera.jpg` 拍照，或用 `va camera --ask "照片里有什么？" --agent codex` 发起照片问答。'];
const roleTranslations = new Map(shippedRoleLines.flatMap(source => {
  const english = translate('en', source);
  const variants = [[source, english]];
  if (source.includes('/tmp/va-selfie.png')) {
    variants.push([source.replace('/tmp/va-selfie.png', './va-selfie.png'), english.replace('/tmp/va-selfie.png', './va-selfie.png')]);
  }
  return variants.flatMap(([chinese, english]) => [[chinese, { 'zh-CN': chinese, en: english }],
    [english, { 'zh-CN': chinese, en: english }]]);
}));

export function localizeRolePrompt(prompt, language) {
  return prompt?.replace(/^[^\r\n]+$/gmu, line => roleTranslations.get(line)?.[language] ?? line);
}

export function groupPersona(character, language) {
  const lines = localizeRolePrompt(character.prompt, 'zh-CN').split(/\r?\n/u)
    .filter(line => !roleTools.includes(line)).join('\n').replaceAll('{{actionCommands}}', '').trim();
  return fillName(localizeRolePrompt(lines, language), character.name).slice(0, 1200).toWellFormed();
}

export function createRolePrompt(background, previousInstructions = '', previousName = 'VA') {
  const knownNames = [previousName, 'VA', '阿哈', '星神', 'Gemini', 'Gemini 娘'];
  const legacyDefault = knownNames.some(name => fillName(defaultRoleBackground, name) === background);
  return [
    previousInstructions.trim(),
    !background || legacyDefault ? defaultRoleBackground : background,
    roleTools.join('\n'),
    '{{actionCommands}}',
  ].filter(Boolean).join('\n\n');
}

export function requestsSelfie(text, name) {
  if (typeof text !== 'string' || text.length > 2200 || quotes.test(text)) return false;
  let request = normalize(text).replace(/[\s，,]+/gu, '')
    .replace(/^(?:请|麻烦)?(?:让(?:她|他|va)?)?/u, '');
  const person = normalize(name).replace(/\s+/gu, '');
  if (person && request.startsWith(person)) request = request.slice(person.length);
  request = request.replace(/^(?:你)?(?:能不能|可以|能)?(?:给我)?/u, '')
    .replace(/(?:发给我|给我)?(?:看看)?(?:吧|吗|嘛|呗)?[。！？!?]*$/u, '');
  return /^(?:发送|发|来|拍)一?(?:张|个)?(?:你(?:自己)?的)?自拍(?:照片?)?$/u.test(request)
    || /^自拍(?:一张|一下)?$/u.test(request)
    || /^(?:please\s+)?send(?:\s+me)?\s+(?:a|your)\s+selfie[.!?]*$/iu.test(text.trim());
}

function characterPerformancePrompt(character, catalog, { style, language, outcomeFirst = true, sharedSession }) {
  const copy = (source, ...values) => translate(language, source, ...values);
  const actions = Object.entries(catalog.actions).filter(([, action]) => action.supported);
  const describeAction = ([id, action]) => copy('- {0}（{1}） · va act {0}', id, copy(action.label));
  const actionList = Object.entries(actionCategories).flatMap(([category, label]) => {
    const group = actions.filter(([, action]) => !action.alternate && (action.category ?? 'custom') === category);
    return group.length ? [copy(label), ...group.map(describeAction)] : [];
  });
  const alternate = actions.filter(([, action]) => action.alternate);
  if (alternate.length) actionList.push(copy('用户指定时可调用的兼容动作'), ...alternate.map(describeAction));
  const expressions = catalog.supportedExpressions.map(id => copy('- {0}（{1}） · va express {0}', id, copy(catalog.expressions[id])));
  const commands = [copy('当前模型可用动作'), actionList.join('\n') || copy('暂无'), '',
    copy('当前模型可用表情'), expressions.join('\n') || copy('暂无')].join('\n');
  const hasCommandSlot = character.prompt?.includes('{{actionCommands}}');
  const role = fillName(localizeRolePrompt(character.prompt, language), character.name)
    ?.replace(/^- (?:每个动作都可以用 `--say`|用 `va act talk-natural --say\b|用 `va express smile` 换表情，用 `va say\b|动作静默播放。用 `va say\b|Use `va express smile` to change the expression and `va say\b|Actions play silently\. Use `va say\b)[^\r\n]*(?:\r?\n|$)/gmu, '')
    .replaceAll('{{actionCommands}}', () => commands);
  return [
    copy('你的 VA 桌面角色名是 {0}。这条身份说明优先于会话里的旧角色设定。平时用「我」自称，需要自报姓名时使用当前角色名。默认用「你」称呼用户，用户明确要求使用某个称呼时按其要求称呼。历史角色名和模型文件名只用于理解之前的内容。', JSON.stringify(character.name)),
    copy('同一个会话可以控制多个 VA 角色。每轮以 VA 本次指定的角色和编号为准，优先于默认身份、收音角色和上一轮的身份。没有指定时使用当前角色。'),
    copy('保持各角色独立的人设、性格和说话风格。只让本轮指定的角色回答和做动作，其他角色保持安静。仅仅提到其他角色的名字不算邀请。'),
    copy('只有用户明确要求多个角色互动时，才分别控制受邀角色。先核对每个角色的编号和可用动作，再分别操作。不要替其他角色编造回复，也不要复述 VA 的角色指令。'),
    role,
    copy('根据用户的请求和你即将说出的回复选择动作和表情。问好时挥手，同意时点头，正式感谢时鞠躬，遇到趣事时大笑。可以用喜悦、惊讶或难过回应当下情绪，也可以在合适的庆祝场合主动表演。平常聊天用自然语气即可。'),
    copy('动作和自拍工具静默执行。切换角色和对话回复的台词只写进最终回复正文，由 VA 自动朗读。只有用户明确要求单独朗读指定台词时，才调用 `va say` 或 `va_say`。这条规则优先于历史提示词里的动作对白要求。'),
    outcomeFirst && copy('回复的第一句先写结果，例如「测试全部通过」或「payments 有 2 个测试失败」。VA 可能只朗读这一句，细节写在后面。'),
    copy('用户明确要求的动作优先。VA 可直接响应明确请求。若本轮已经收到 VA 的动作安排反馈，正常回应即可。一次回复最多主动选择一个动作和一个表情。提到、引用或否定某个动作时保持原状。'),
    copy('想主动跳舞时，选一种可用舞步。'),
    copy('用户要求在某个动作或表情下自拍时，直接给自拍工具传入当前模型支持的 action 和 expression 编号。CLI 对应 `va selfie --action <动作> --expression <表情>`。两个参数均可省略。由有附件能力的频道或自拍工具发送图片。自拍成功后只交付图片。拍摄或发送失败时说明原因。'),
    copy('只有用户明确要求使用实体摄像头时，才调用 `va_camera` 或 `va camera` 拍照。用户询问照片内容时，读取照片或用照片问答，按用户问题回复。'),
    !hasCommandSlot && commands,
    copy(style === 'text'
      ? '本地文本会话的动作必须通过工具执行，此规则取代历史提示词中通过回复触发动作的要求。普通聊天直接回复正文。需要表演时调用 `va_perform`，传入当前模型支持的 `action` 或 `expression`，也可以同时传入两者。若没有 MCP 工具但可以执行本机命令，就通过终端实际调用 `va perform`。动作在后台播放，工具返回任务 ID 后即可回复。用户可见的回复只写自然语言正文，禁止输出 VA 动作标记、命令或工具参数来触发动作。工具不可用且 VA 未安排表演时，继续正常回复，用户明确要求表演时说明本轮无法执行。'
      : '用自然语言表达本轮主动表演的意图。将「我来挥手」「我来侧步摇摆」或「我露出微笑」这类第一人称短句单独说完，名称使用上面列出的动作或表情。正常聊天时直接说话。'),
    sharedSession && (language === 'en'
      ? 'For multi-avatar requests, check va_profile_list and va_group_status first. Use the host profile for group tools. Reuse existing assignments, including pending ones. Only when asked to set up a new member, use va_group_join for a shared session or va_group_assign with {"id":"ray","agent":{"provider":"claude","newSession":true}} for a child. To resume, replace newSession with sessionId. For individual settings use va_config_get and va_config_set with the member ID in top-level profile. Do not change mode on a member with groupHost. If any invited member has agent, use va_group_direct with {"orders":[{"role":"ray","instruction":"Introduce yourself"}]}. Use instruction for independent speakers and text for shared ones. For shared-only scenes use va_group_play with mode (solo, group, theater) and turns (role, text, optional action and expression). Stop with va_group_stop. CLI equivalents use va config run group-status, group-assign, group-direct and group-play. Do not call group-chat from this session or repeat the dialogue.'
      : '多角色互动先用 va_profile_list、va_group_status 查角色和已有分配。组队工具的 profile 填主角色编号。pending 表示已分配，首次发言才创建，沿用即可。仅在用户要求添加角色时，共享会话用 va_group_join，独立会话用 va_group_assign，例如 {"id":"小雪","agent":{"provider":"claude","newSession":true}}，续接把 newSession 换成 sessionId。配置单个角色用 va_config_get、va_config_set，顶层 profile 填该成员编号。已有 groupHost 的成员保留原接入模式。受邀成员中有 agent 时用 va_group_direct，例如 {"orders":[{"role":"小雪","instruction":"介绍一下自己"}]}。独立角色填 instruction 发言任务，共享角色填 text 台词。纯共享演出用 va_group_play，参数含 mode（solo 一句、group 2–6 句、theater 最多 12 句）和 turns 数组，每句含 role、text，可选 action、expression。停止用 va_group_stop。CLI 用 va config run group-status、group-assign、group-direct、group-play。不要用 group-chat 请求当前会话，不复述已分派的台词。'),
    sharedSession && (language === 'en'
      ? 'For introductions, schedule every invited avatar once in one call, in the requested order or host first then roster order. A successful call queues playback. Do not announce completion while anyone is still speaking.'
      : '轮流自我介绍时，一次安排所有受邀角色，每人一次。按用户指定的顺序，未指定时主角色先说，再按成员列表顺序。工具返回成功表示台词已排队，播放结束前不要宣布介绍完毕。'),
    sharedSession && (language === 'en'
      ? 'For [VA management @host] requests, use VA tools or the CLI as the host. Check profiles and settings before making changes. Use va_profile_open with settings=false and va_profile_close for existing profiles. When switching teams, start and verify the new team before closing the old one. Close the old host last. Preserve bindings. Verify the result and report any failure without claiming success.'
      : '收到 [VA management @主角色编号] 时，由主会话使用 VA 工具或 CLI 实际处理。先查角色和配置，已有角色用 va_profile_open（settings=false）和 va_profile_close 开关。换队先打开并确认新队就绪，再关闭旧队，最后退出旧主角色。保留原绑定。核实后再报告结果，失败时说明原因，不能只用台词表示已完成。'),
    responseLanguage(language),
  ].filter(Boolean).join('\n\n');
}

export function chatPerformancePrompt(character, catalog, extra = '', style = 'text', language = defaultLanguage, options = {}) {
  return [fillName(extra, character.name), characterPerformancePrompt(character, catalog, { ...options, style, language })].filter(Boolean).join('\n\n');
}

export function doubaoVoicePrompt(character, catalog, language = defaultLanguage) {
  const copy = (source, ...values) => translate(language, source, ...values);
  const supported = Object.values(catalog.actions).filter(action => action.supported);
  const dances = supported.filter(action => action.category === 'dance');
  const gestures = supported.filter(action => !action.alternate && !['dance', 'idle', 'speech'].includes(action.category))
    .map(action => action.label);
  const faces = catalog.supportedExpressions.map(id => catalog.expressions[id]).filter(Boolean);
  const examples = [
    dances.length > 0 && copy('「我现在跳一段{0}」', copy((dances.find(action => action.label !== catalog.actions.dance?.label) ?? dances[0]).label)),
    catalog.supportedExpressions.includes('smile') && copy('「我露出一个微笑」'),
  ].filter(Boolean);
  const list = names => names.map(name => copy(name)).join(copy('、'));
  return [
    copy('你在我的桌面上有一个叫「{0}」的身体。VA 会根据你在通话中的回复调整桌面角色的动作和表情。', character.name),
    dances.length > 0 && copy('可以跳的舞步有{0}。', list(dances.map(action => action.label))),
    gestures.length > 0 && copy('可以做的动作有{0}。', list(gestures)),
    faces.length > 0 && copy('可以做的表情有{0}。', list(faces)),
    examples.length > 0 && copy('如果你想现在表演，可以像{0}这样自然地说。', examples.join(copy('或'))),
    copy('你照常聊天就好。'),
    responseLanguage(language),
  ].filter(Boolean).join(language === 'en' ? ' ' : '');
}

function matchesPerformance(text, id, label, synonyms = []) {
  return [id, label, translate('en', label), ...synonyms].some(word => word && normalize(word) === text);
}

function findPerformance(text, catalog, expressionOnly = false) {
  if (!expressionOnly) {
    const action = Object.entries(catalog.actions).find(([id, entry]) => entry.supported &&
      matchesPerformance(text, id, entry.label, Object.hasOwn(actionWords, id) ? actionWords[id] : []));
    if (action) return { action: action[0] };
  }
  const expression = catalog.supportedExpressions.find(id =>
    matchesPerformance(text, id, catalog.expressions[id], expressionWords[id]));
  if (expression) return { expression };
}

function englishPerformance(text, catalog) {
  const expression = /^(?:show|make|put on) (?:a |an |the )?(.+?)(?: expression)?$/u.exec(text);
  if (expression) return findPerformance(expression[1], catalog, true);
  const action = text.replace(/^(?:do|perform) (?:the |a )?/u, '').replace(/ for (?:me|us|you)$/u, '');
  const namedDance = action.replace(/ dance$/u, '');
  if (action === 'dance') {
    const supportedDance = danceActions.find(id => catalog.actions[id]?.supported);
    if (supportedDance) return { action: supportedDance };
  }
  return findPerformance(action, catalog) ?? (namedDance !== action ? findPerformance(namedDance, catalog) : undefined);
}

const unquote = text => text.replace(/```[\s\S]*?```|「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"|‘[^’]*’|(?<![\p{L}])'[^']*'(?![\p{L}])|`[^`]*`/gu, ' ');

export function doubaoReplyPerformance(reply, characterName, catalog) {
  const name = normalize(characterName);
  let spoken = normalize(reply);
  if (name) {
    for (const [open, close] of [['“', '”'], ['‘', '’'], ['「', '」'], ['『', '』'], ['"', '"'], ["'", "'"]]) {
      spoken = spoken.replaceAll(open + name + close, () => name);
    }
  }
  spoken = unquote(spoken);
  const compactName = name.replace(/\s+/gu, '');
  const bodies = [
    ...(compactName ? [compactName + '的身体', compactName + '身体', compactName] : []),
    '桌面上的身体', '桌面身体', '桌面角色', '我的身体', '这个身体', '身体',
  ];
  const dances = Object.entries(catalog.actions).filter(([, action]) => action.category === 'dance' && action.supported);
  for (const clause of spoken.split(/[，,。.!！?？；;~～\n：:]+/u)) {
    const statement = /^(?:(?:好呀|好啊|好的|好|嗯|那(?:么)?|这次)\s*)*(?:让我|我)\s*(?:(?:现在就|这就|现在|马上|立刻|开始|给你|为你|就|来|要)\s*)*(.+)$/u.exec(clause.trim());
    if (!statement) continue;
    let intent = statement[1].replace(/\s+/gu, '').replace(/(?:给你看|一下|啦|咯|喽|哦|吧)+$/u, '');
    if (/^[用让]/u.test(intent)) {
      const body = bodies.find(candidate => intent.startsWith(candidate, 1));
      if (body) intent = intent.slice(1 + body.length);
    }
    const namedDance = intent.replace(/^(?:(?:跳|表演)(?:一[段支个])?|一[段支个])/u, '');
    const specific = dances.find(([, action]) => {
      const label = normalize(action.label).replace(/\s+/gu, '');
      return label === intent || label === namedDance;
    });
    if (specific) return { action: specific[0] };
    if (/^(?:跳起来了?|跳起舞来|跳(?:一(?:小)?[段支个]|个)?舞(?:蹈)?|来一段舞)(?:(?:先|接着|然后).+)?$/u.test(intent)) {
      const dance = dances.find(([, action]) => !action.alternate) ?? dances[0];
      if (dance) return { action: dance[0] };
    }
    const face = /^(?:露出|换上|做出|摆出|给你)?(?:一个|一副)?(.+?)(?:的?表情)?$/u.exec(intent)?.[1];
    const smile = /^(?:微微一笑|(?:弯弯的)?笑眼)$/u.test(face ?? '');
    if (face && (face !== intent || smile)) {
      const label = smile ? '微笑' : face;
      const effect = findPerformance(label, catalog, true);
      if (effect) return effect;
    }
    const gesture = findPerformance(intent, catalog);
    if (gesture) return gesture;
  }
  return replyPerformance(reply, catalog);
}

export function danceRequestProblem(intent, catalog, queued = 0, limit = 4) {
  if (!intent) return undefined;
  const supported = intent.action
    ? Boolean(catalog.actions[intent.action]?.supported)
    : Object.entries(catalog.actions).some(([id, action]) => id !== 'dance' && action.category === 'dance' && action.supported);
  if (!supported) return new ControlError('MODEL_ACTION', '当前模型不支持这个舞步，可在「动作」查看可用动作。');
  if (queued + intent.count > limit) return new ControlError('BUSY', '舞步已经排满，等这几段跳完再试。');
}

export function requestedPerformance(input, name, catalog) {
  if (typeof input !== 'string' || input.length > 2200 || quotes.test(input)) return;
  const dance = danceIntent(input, name);
  if (dance) return { dance };
  const text = normalize(input);
  const person = normalize(name);
  let request = text.replace(/^(?:(?:请|麻烦|拜托|能不能|可以|能否|现在|我想让|我想看|让)[，,\s]*)+/u, '');
  if (person && request.startsWith(person)) request = request.slice(person.length).replace(/^[,，:：\s]+/u, '');
  request = request.replace(/^(?:(?:你|她|他|请|能不能|可以|能否|给我|帮我|来个|来一段|表演)[,，\s]*)+/u, '')
    .replace(/(?:给我看|让我看看|一下|好不好|好吗|[吧吗嘛,，.!?。！？\s])+$/u, '');
  if (/^(?:露出|做出|做个|切换到?|换成|表情)/u.test(request)) {
    return findPerformance(request.replace(/^(?:露出|做出|做个|切换到?|换成|表情)\s*/u, '').replace(/表情$/u, ''), catalog, true);
  }
  const english = text.replace(/^(?:please\s+)?(?:(?:can|could|would) you\s+)?(?:please\s+)?/u, '')
    .replace(/(?: please)?[.!?]*$/u, '');
  return findPerformance(request, catalog) || englishPerformance(english, catalog);
}

export function replyPerformance(reply, catalog) {
  const text = reply.trim();
  const marker = /(?:^|\r?\n)\[\[va ([^\r\n]+)\]\][ \t]*$/u.exec(text);
  if (marker) {
    const parts = marker[1].split(/\s+/u).map(part => part.split('='));
    const fields = new Map(parts);
    const speech = text.slice(0, marker.index).trim();
    if (fields.size !== parts.length || parts.some(([key, id, ...extra]) =>
      !['action', 'expression'].includes(key) || !performanceId.test(id ?? '') || extra.length)) return { speech };
    const action = fields.get('action');
    const expression = fields.get('expression');
    return { speech, action: Object.hasOwn(catalog.actions, action) && catalog.actions[action].supported ? action : undefined,
      expression: catalog.supportedExpressions.includes(expression) ? expression : undefined };
  }
  const spoken = unquote(text);
  for (const [, sentence, punctuation] of spoken.matchAll(/([^。！？.!?]+)([。！？.!?]|$)/gu)) {
    if (punctuation === '?' || punctuation === '？') continue;
    const line = normalize(sentence).replace(/\s+/gu, ' ');
    const english = /^(?:(?:sure|okay|ok|all right|of course),\s*)?i(?:(?:['’]ll| will)|(?:['’]m| am) going to)\s+(.+)$/u.exec(line);
    if (english) {
      const effect = englishPerformance(english[1].replace(/^(?:now |go ahead and )/u, ''), catalog);
      if (effect) return { speech: text, ...effect };
    }
  }
  for (const sentence of spoken.split(/[\n。！？.!?，,]/u)) {
    const line = normalize(sentence);
    if (quotes.test(sentence)) continue;
    const face = /^(?:我(?:露出|换上|做出)|看我的)\s*(.+?)(?:表情)?$/u.exec(line);
    const act = /^(?:那)?(?:我来|我这就|我给你|让我来|看我)(?:表演)?\s*(.+)$/u.exec(line);
    const actionText = act?.[1].replace(/(?:给你看|吧|啦)$/u, '');
    const dance = actionText && danceIntent(actionText);
    const danceId = dance && (dance.action ?? danceActions.find(id => catalog.actions[id]?.supported) ?? 'dance');
    const effect = face && findPerformance(face[1], catalog, true)
      || actionText && findPerformance(actionText, catalog)
      || danceId && catalog.actions[danceId]?.supported && { action: danceId };
    if (effect) return { speech: text, ...effect };
  }
  if (/^\s*哈哈[哈！!，,。\s]/u.test(spoken) && catalog.actions.laugh?.supported) {
    return { speech: text, action: 'laugh' };
  }
  return { speech: text };
}

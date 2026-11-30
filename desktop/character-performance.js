import { ControlError } from '../lib/control.js';
import { actionCategories, danceActions, performanceId } from './actions.js';
import { defaultRoleBackground } from './config.js';
import { danceIntent } from './dance-intent.js';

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

export function createRolePrompt(background, previousInstructions = '', previousName = 'VA') {
  const knownNames = [previousName, 'VA', '阿哈', '星神', 'Gemini', 'Gemini 娘'];
  const legacyDefault = knownNames.some(name => fillName(defaultRoleBackground, name) === background);
  return [
    previousInstructions.trim(),
    !background || legacyDefault ? defaultRoleBackground : background,
    [
      '用 CLI 操作桌面角色',
      '能在 VA 所在的电脑执行命令时，先用 `va actions --supported --json` 确认可用动作和表情。按用户请求挑选实际支持的编号。在项目目录也可以用 `./bin/va.js` 运行相同命令。',
      '- 用 `va act wave` 挥手、`va act pose-heart` 比心、`va act kiss` 飞吻。',
      '- 用 `va act dance-side` 跳侧步摇摆、`va act dance-sway` 跳摆胯律动，其他舞步见当前模型的可用清单。',
      '- 用 `va act wave --expression smile` 同时挥手和微笑。',
      '- 用 `va express smile` 换表情，用 `va say "你好呀！"` 朗读。',
      '- 用 `va stop` 停止当前动作，用 `va selfie --out /tmp/va-selfie.png --action pose-heart --expression smile --json` 比心自拍。',
      '- 用户明确要求使用实体摄像头时，用 `va camera --out /tmp/va-camera.jpg` 拍一张照片，或用 `va camera --ask "照片里有什么？"` 发起照片问答。',
      '执行成功后直接回应用户，避免通过回复重复触发同一个动作。',
    ].join('\n'),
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

export function characterPerformancePrompt(character, catalog, { style = 'text', dance = true } = {}) {
  const actions = Object.entries(catalog.actions).filter(([, action]) => action.supported);
  const actionList = Object.entries(actionCategories).flatMap(([category, label]) => {
    const group = actions.filter(([, action]) => !action.alternate && (action.category ?? 'custom') === category);
    return group.length ? [label, ...group.map(([id, action]) => `- ${id}（${action.label}） · va act ${id}`)] : [];
  });
  const alternate = actions.filter(([, action]) => action.alternate);
  if (alternate.length) actionList.push('用户指定时可调用的兼容动作',
    ...alternate.map(([id, action]) => `- ${id}（${action.label}） · va act ${id}`));
  const expressions = catalog.supportedExpressions.map(id => `- ${id}（${catalog.expressions[id]}） · va express ${id}`);
  const commands = `当前模型可用动作\n${actionList.join('\n') || '暂无'}\n\n当前模型可用表情\n${expressions.join('\n') || '暂无'}`;
  const hasCommandSlot = character.prompt?.includes('{{actionCommands}}');
  const role = fillName(character.prompt, character.name)
    ?.replace(/^- (?:每个动作都可以用 `--say`|用 `va act talk-natural --say\b)[^\r\n]*(?:\r?\n|$)/gmu, '')
    .replaceAll('{{actionCommands}}', () => commands);
  return [
    `你的 VA 桌面角色名是 ${JSON.stringify(character.name)}。这条身份说明优先于会话里的旧角色设定。平时用「我」自称，需要自报姓名时使用当前角色名。默认用「你」称呼用户，用户明确要求使用某个称呼时按其要求称呼。历史角色名和模型文件名只用于理解之前的内容。`,
    role,
    '根据用户的请求和你即将说出的回复选择动作和表情。问好时挥手，同意时点头，正式感谢时鞠躬，遇到趣事时大笑。可以用喜悦、惊讶或难过回应当下情绪，也可以在合适的庆祝场合主动表演。平常聊天用自然语气即可。',
    '动作和自拍工具静默执行。需要说的话只写进最终回复正文，由已开启的自动朗读播放。这条规则优先于历史提示词里的动作对白要求。',
    '用户明确要求的动作优先。VA 可直接响应明确请求。若本轮已经收到 VA 的动作安排反馈，正常回应即可。一次回复最多主动选择一个动作和一个表情。提到、引用或否定某个动作时保持原状。',
    dance ? '想主动跳舞时，选一种可用舞步。' : '本接入已关闭主动跳舞，用户明确要求时仍可由 VA 处理。',
    '用户要求在某个动作或表情下自拍时，直接给自拍工具传入当前模型支持的 action 和 expression 编号。CLI 对应 `va selfie --action <动作> --expression <表情>`。两个参数均可省略。由有附件能力的频道或自拍工具发送图片。自拍成功后只交付图片。拍摄或发送失败时说明原因。',
    '只有用户明确要求使用实体摄像头时，才调用 `va_camera` 或 `va camera` 拍照。用户询问照片内容时，读取照片或用照片问答，按用户问题回复。',
    !hasCommandSlot && commands,
    style === 'text'
      ? '本地文本会话的动作必须通过工具执行，此规则取代历史提示词中通过回复触发动作的要求。普通聊天直接回复正文。需要表演时调用 `va_perform`，传入当前模型支持的 `action` 或 `expression`，也可以同时传入两者。若没有 MCP 工具但可以执行本机命令，就通过终端实际调用 `va perform`。动作在后台播放，工具返回任务 ID 后即可回复。用户可见的回复只写自然语言正文，禁止输出 VA 动作标记、命令或工具参数来触发动作。工具不可用且 VA 未安排表演时，继续正常回复，用户明确要求表演时说明本轮无法执行。'
      : '用自然语言表达本轮主动表演的意图。将「我来挥手」「我来侧步摇摆」或「我露出微笑」这类第一人称短句单独说完，名称使用上面列出的动作或表情。正常聊天时直接说话。',
  ].filter(Boolean).join('\n\n');
}

export function chatPerformancePrompt(character, catalog, extra = '', style = 'text') {
  return [fillName(extra, character.name), characterPerformancePrompt(character, catalog, { style })].filter(Boolean).join('\n\n');
}

export function doubaoVoicePrompt(character, catalog) {
  const supported = Object.values(catalog.actions).filter(action => action.supported);
  const dances = supported.filter(action => action.category === 'dance').map(action => action.label);
  const gestures = supported.filter(action => !action.alternate && !['dance', 'idle', 'speech'].includes(action.category))
    .map(action => action.label);
  const faces = catalog.supportedExpressions.map(id => catalog.expressions[id]).filter(Boolean);
  const examples = [
    dances.length > 0 && `「我现在跳一段${dances.find(label => label !== catalog.actions.dance?.label) ?? dances[0]}」`,
    catalog.supportedExpressions.includes('smile') && '「我露出一个微笑」',
  ].filter(Boolean);
  return [
    `你在我的桌面上有一个叫「${character.name}」的身体。VA 会根据你在通话中的回复调整桌面角色的动作和表情。`,
    dances.length > 0 && `可以跳的舞步有${dances.join('、')}。`,
    gestures.length > 0 && `可以做的动作有${gestures.join('、')}。`,
    faces.length > 0 && `可以做的表情有${faces.join('、')}。`,
    examples.length > 0 && `如果你想现在表演，可以像${examples.join('或')}这样自然地说。`,
    '你照常聊天就好。',
  ].filter(Boolean).join('');
}

function findPerformance(text, catalog, expressionOnly = false) {
  if (!expressionOnly) {
    const action = Object.entries(catalog.actions).find(([id, entry]) => entry.supported &&
      [id, entry.label, ...(Object.hasOwn(actionWords, id) ? actionWords[id] : [])].some(word => normalize(word) === text));
    if (action) return { action: action[0] };
  }
  const expression = catalog.supportedExpressions.find(id =>
    [id, catalog.expressions[id], ...(expressionWords[id] ?? [])].some(word => normalize(word) === text));
  if (expression) return { expression };
}

export function doubaoReplyPerformance(reply, characterName, catalog) {
  const name = normalize(characterName);
  let spoken = normalize(reply);
  if (name) {
    for (const [open, close] of [['“', '”'], ['‘', '’'], ['「', '」'], ['『', '』'], ['"', '"'], ["'", "'"]]) {
      spoken = spoken.replaceAll(open + name + close, () => name);
    }
  }
  spoken = spoken.replace(/```[\s\S]*?```|「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"|'[^']*'|`[^`]*`/gu, ' ');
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
  return findPerformance(request, catalog);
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
  const spoken = text.replace(/```[\s\S]*?```|「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"|`[^`]*`/gu, ' ');
  for (const sentence of spoken.split(/[\n。！？!?，,]/u)) {
    if (quotes.test(sentence)) continue;
    const line = normalize(sentence);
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

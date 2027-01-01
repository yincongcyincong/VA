const zhPrefix = /^(?:(?:现在|然后|接着|马上|先|再|请|麻烦|帮我|给我|我(?:现在)?(?:想|要)|能不能|能否|能|可不可以|可以|你们|你|大家|都),*)+/u;
const zhAction = /^(?:打开|关闭|关掉|关了|开启|启动|退出|重启|显示|隐藏|切换|更换|换成|换|添加|加入|移除|新建|创建|绑定|解绑|解除绑定|修改|设置|调整|调[低高大小]|查看|列出|停止|开始|启用|禁用|恢复|重置|保存|加载|配置)/u;
const zhSetting = /^(?:设置|配置|模型|音色|声音|语速|(?:麦克风)?音量|麦克风|监听|字幕|翻译|语音(?:模式|输入|输出|识别|合成)|鼠标穿透|屏幕(?:观测|识别)|名字唤醒|自动朗读|会话|智能体|agent|群聊模式|剧场模式|人设|提示词|角色名|名字|角色列表|主题|语言)$/u;
const zhCast = /(?:队(?:伍|模式)?|侠|角色|头像|形象|成员|队员|全员|所有人|大家|[你他她]们|其他人|伙伴|警长|警员|机器人|所有va)$/u;
const enAction = /^(?:open|close|launch|start|stop|quit|restart|hide|show|list|switch|change|set|configure|enable|disable|turn|mute|unmute|add|remove|create|bind|unbind|link|unlink|load|reset)\b\s*/u;
const enTarget = /\b(?:va|avatars?|characters?|profiles?|teams?|squads?|groups?|members?|roster|avatar list|everyone|settings|configuration|models?|voices?|volume|microphone|mic|listening|captions|sessions?|agents?|wake word|theme|language)$/u;

function chinese(text, names) {
  const command = text.replace(/\s+/gu, '').replace(/(?:一下|吧|好吗|可以吗|吗|呗|呀|啦)$/u, '');
  if (/^(?:请)?(?:你们|大家|全员)(?:全部|都)?(?:退出|下线|关闭|关掉)$/u.test(command)) return true;
  const request = command.replace(zhPrefix, '');
  if (/^(?:音量|语速)调[大小高低快慢到]/u.test(request)) return true;
  const action = request.match(zhAction)?.[0];
  const cast = request.match(/^让(.{1,40}?)(?:全体|全部|都)?(?:退出|下线|上线|离开队伍|加入队伍)(?:$|,|然后)/u);
  let object;
  if (cast) {
    object = cast[1];
  } else if (action) {
    object = request.slice(action.length).replace(/^(?:一下|到|至|成|为|个|一组|一个)/u, '');
  } else {
    const parts = request.match(/^(?:把|将)(.{1,40}?)(?:关掉|关了|关闭|打开|启动|移除|加入|切换|换成|改成|设为|调[低高大小快慢到]|退出|[开关]$)/u);
    if (!parts) return false;
    object = parts[1].replace(/(?:全都|全部|都)$/u, '');
  }
  const target = object.split(/(?:然后|接着|换成|改成|设为|到|为|,)/u)[0];
  const setting = target.split('的').at(-1).replace(/^(?:当前|新|这[个组]|va)/u, '').replace(/\d+%?$/u, '');
  return target === 'va' || zhCast.test(target) || zhSetting.test(setting) ||
    target.split(/[和与、]/u).every(name => names.has(name));
}

function english(text, names) {
  const request = text.replace(/^(?:(?:please|now|can you|could you|would you|help me|everyone)[, ]+)+/u, '');
  if (!enAction.test(request)) return false;
  const target = request.replace(enAction, '').replace(/^(?:on |off |to |the |my |your )/u, '')
    .split(/\s+(?:and|to|from|with|for)\s+/u)[0].replace(/ (?:on|off|please)$/u, '');
  return enTarget.test(target) || names.has(target);
}

export function isManagementRequest(text, members = []) {
  if (typeof text !== 'string' || text.length > 2200) return false;
  const input = text.normalize('NFKC').trim().toLowerCase().replace(/[。!?.\s]+$/u, '');
  if (!input || /^(?:如果|假如|假设|要是|当|等到|不要|别|不用|不想|我不)|,\s*(?:会|能|有什么|怎么|为什么)|会(?:怎么样|怎样|发生什么|有什么)/u.test(input)) return false;
  const names = new Set(members.flatMap(m => [m.name, m.id]).filter(Boolean).map(name => name.normalize('NFKC').toLowerCase()));
  return english(input, names) || chinese(input, names);
}

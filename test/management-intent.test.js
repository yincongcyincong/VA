import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isManagementRequest } from '../desktop/management-intent.js';

const members = [{ id: 'jett', name: '乐迪' }, { id: 'ray', name: '小爱' }];

test('direct roster commands take priority over dialogue even with speech recognition noise', () => {
  for (const text of [
    '现在关闭所有的铁铁什么飞侠 ，然后打开彩虹护卫队的所有人',
    '现在关闭所有的超级飞侠。', '打开彩虹护卫队', '请帮我切换到星光小队',
    '把你们全都关掉吧', '大家都退出', '关闭所有角色', '你们帮我把乐迪关了',
    '开启小爱', '请移除 jett', '换一组角色', '切换队伍', '请把小爱加入当前会话',
    '关闭所有人', '切换到彩虹护卫队', '大家都关闭', '把其他角色都退出',
    '你们都关掉', '请把小爱和乐迪都关掉', '关闭所有 VA',
    '我现在想关闭超级飞侠，打开另一些', '把他们关掉', '让大家都退出',
    '让超级飞侠全体退出，然后打开彩虹护卫队', '请让小爱上线', '切换到彩虹护卫队模式',
    'Please close all avatars and open the Rainbow team.', 'Switch to the blue squad',
    'Open Ray', 'Remove Jett from the group', 'Show the avatar list',
  ]) assert.equal(isManagementRequest(text, members), true, text);
});

test('direct VA settings and session commands request the host', () => {
  for (const text of [
    '请打开设置', '修改一下配置', '把乐迪的音色换成小明', '帮我换个模型',
    '重启 VA', '关闭 VA', '退出VA', '把麦克风关掉', '开启监听', '绑定当前会话', '解绑智能体',
    '切换音色到小蝶', '切换角色到新角色', '把音量调小一点', '把你的名字改成小雪', '换个声音',
    '把麦克风关一下', '开启屏幕识别', '切换模型为小爱', '设置音量50%',
    '请切换到新的语音模式', '音量调低一点', '你能帮我关闭麦克风吗？',
    'Open settings', 'Can you turn the microphone off?', 'Change my avatar model to Ray',
    'Bind the current session', 'Please change the voice to Amy',
  ]) assert.equal(isManagementRequest(text, members), true, text);
});

test('mentions, questions, conditions, negations, performances and unrelated commands remain dialogue', () => {
  for (const text of [
    '你喜欢彩虹护卫队吗', '介绍一下超级飞侠', '彩虹护卫队是什么', '乐迪和小爱一起跳舞',
    '你们每个人都介绍一下', '大家挥挥手', '换成小爱回答', '换一个故事', '打开翅膀',
    '打开窗户', '打开超级飞侠的动画片', '把灯关掉', '设置闹钟', '帮我打开浏览器',
    '你知道怎么打开设置吗？', '关闭麦克风会怎么样？', '打开设置后会发生什么',
    '不要关闭超级飞侠', '别把乐迪关了', '如果我让你关闭所有角色，然后打开彩虹护卫队呢',
    '为什么麦克风关了', '我昨天把乐迪关了', '请不要把麦克风关了', '我把超级飞侠关掉了',
    '请不要把所有角色关闭', '超级飞侠关闭了', '现在你们的音色好听吗',
    '打开麦克风，会发生什么？', '关掉模型后会怎么样', '你们都别退出', '把麦克风关了会怎么样',
    '他说“关闭所有角色”', '请重复「打开设置」', '我想知道怎么换音色',
    'Do you like the Rainbow team?', 'Tell me about the new team', 'Close your eyes',
    'Open the window', 'Turn on the TV', 'Change the subject', 'Please do not close Jett',
    'What if I close all avatars?', 'If I open settings, what happens?', 'Say “close all avatars”',
  ]) assert.equal(isManagementRequest(text, members), false, text);
});

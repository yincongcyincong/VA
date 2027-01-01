import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bone, Group, Quaternion, Vector3 } from 'three';
import { actions, danceActions } from '../desktop/actions.js';
import { createAnimationTimeline } from '../desktop/animation-timeline.js';
import { chatPerformancePrompt, createRolePrompt, danceRequestProblem, doubaoReplyPerformance, doubaoVoicePrompt,
  localizeRolePrompt, replyPerformance, requestedPerformance, requestsSelfie } from '../desktop/character-performance.js';
import { danceMotion } from '../desktop/dance-motion.js';
import { createFootwork } from '../desktop/footwork.js';
import { readConfig } from '../desktop/config.js';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileAnimation } from '../desktop/motion-rig.js';
import { actionDialogue, compilePerformance, describePerformance, mergePerformanceActions, performanceDefaults,
  resolvePerformanceAction } from '../desktop/performance-config.js';
import { blendMouthMotion, createSpeechMotion, smoothMouthWeight, textSpeechDuration } from '../desktop/speech-motion.js';

const model = { mode: 'vrm', clips: [], bones: ['head'], motions: Object.keys(actions), morphs: ['happy'] };

test('static models can react to petting without inventing bones or overriding custom motions', () => {
  const media = { mode: 'static', bones: [], clips: [], motions: [], morphs: [], footwork: false };
  const catalog = compilePerformance({});
  const supported = describePerformance(catalog, media).actions;
  assert.equal(supported.pet.supported, true);
  assert.equal(supported.wave.supported, false);
  assert.equal(resolvePerformanceAction(catalog.actions.pet, model).timeline, undefined);
  const { timeline } = resolvePerformanceAction(catalog.actions.pet, media);
  const movement = createAnimationTimeline(timeline, new Map());
  assert.deepEqual(movement.apply(0, 1).toArray(), [0, 0, 0, 0]);
  assert.ok(movement.apply(.26, 1).y > 0);
  assert.deepEqual(movement.apply(1, 1).toArray(), [0, 0, 0, 0]);
  const custom = { keyframes: [{ at: .5, root: [0, .03, 0, 0] }] };
  const override = compilePerformance({ actions: { pet: { timeline: custom } } });
  assert.deepEqual(resolvePerformanceAction(override.actions.pet, media).timeline, custom);
  const needsRig = compilePerformance({ actions: { pet: { bones: { head: [5, 0, 0] } } } });
  assert.equal(describePerformance(needsRig, media).actions.pet.supported, false);
});

test('built-in catalog exposes nine dance actions and three choices in other categories', () => {
  const catalog = describePerformance(compilePerformance({}), model);
  assert.deepEqual(Object.entries(catalog.actions).filter(([, action]) => action.category === 'dance' && !action.alternate)
    .map(([id]) => id), danceActions);
  assert.equal(danceActions.length, 9);
  assert.equal(compilePerformance(performanceDefaults).actions['dance-step-touch'].motion, 'dance-step-touch');
  for (const category of ['speech', 'greeting', 'interaction', 'emotion', 'pose']) {
    assert.equal(Object.values(catalog.actions).filter(action => action.category === category && !action.alternate).length, 3);
  }
  assert.deepEqual(Object.entries(catalog.actions).filter(([, action]) => action.category === 'idle' && action.seconds > 0)
    .map(([id]) => id), ['idle-look', 'idle-shift']);
  assert.equal(catalog.actions.dance.alternate, true);
  assert.ok(catalog.supportedExpressions.includes('smile'));
});

test('old profiles cannot restore the retired stretch or break other actions', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'va-idle-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'performance.json');
  const old = JSON.stringify({ actions: {
    'idle-stretch': { label: '伸懒腰', category: 'idle', seconds: 3.6, motion: 'idle-stretch' },
    'old-alias': { label: '旧动作', seconds: 3, motion: 'idle-stretch' },
    'custom-pose': { label: '自定义', seconds: 2, motion: 'idle-stretch', bones: { head: [0, 5, 0] } },
    wave: { seconds: 4 },
    angry: { animation: { body: { bones: { head: ['.22 * angry - .08 * stretch', 0, 0] } } } },
  } });
  await writeFile(file, old);
  const saved = await readConfig(file, performanceDefaults, 'PERFORMANCE_CONFIG', 'performance.json');
  const catalog = compilePerformance(saved);
  assert.ok(!Object.hasOwn(saved.actions, 'idle-stretch'));
  assert.ok(!Object.hasOwn(catalog.actions, 'idle-stretch'));
  assert.ok(!Object.hasOwn(catalog.actions, 'old-alias'));
  assert.deepEqual(catalog.actions['custom-pose'].bones.head, [0, 5, 0]);
  assert.equal(catalog.actions.wave.seconds, 4);
  assert.equal(await readFile(file, 'utf8'), old);
  const character = join(folder, 'character.json');
  await writeFile(character, JSON.stringify({ dialogue: { 'idle-stretch': ['旧台词'], wave: ['你好'] } }));
  const { dialogue } = await readConfig(character, {}, 'CHARACTER_CONFIG', 'character.json');
  assert.deepEqual(dialogue, { wave: ['你好'] });
});

test('custom actions retain dialogue and require model clips and bones', () => {
  const compiled = compilePerformance({
    actions: { stretch: { label: '伸展', seconds: 2, clip: 'Stretch', bones: { head: [5, 0, 0] }, dialogue: ['{{name}}伸个懒腰'] } },
  });
  assert.deepEqual(compiled.actions.stretch.dialogue, ['{{name}}伸个懒腰']);
  assert.equal(describePerformance(compiled, model).actions.stretch.supported, false);
  assert.equal(describePerformance(compiled, { ...model, clips: ['Stretch'], bones: [] }).actions.stretch.supported, false);
  assert.equal(describePerformance(compiled, { ...model, clips: ['Stretch'] }).actions.stretch.supported, true);
  assert.throws(() => compilePerformance({ actions: { wave: { category: 'unknown' } } }), /category/);
  assert.throws(() => compilePerformance({ actions: { wave: { bones: { head: [181, 0, 0] } } } }), /bones/);
  assert.throws(() => compilePerformance({ expressions: { smile: { vrm: { happy: 2 } } } }), /权重/);
});

test('model-specific settings inherit defaults and can be overridden independently', () => {
  const patch = mergePerformanceActions({ 'pose-heart': { models: { 'builtin:Claude': { wristRoll: .4 } } } }, {
    'pose-heart': { models: { 'builtin:Qwen': { timeline: null, armBase: 'motion' } } },
    'heart-photo': { label: '比心留影', seconds: 3, motion: 'pose-heart' },
  });
  const { actions } = compilePerformance({ actions: patch });
  const resolve = (id, modelKey) => resolvePerformanceAction(actions[id], { modelKey });
  assert.equal(resolve('pose-heart', 'builtin:Qwen').timeline, null);
  assert.equal(resolve('pose-heart', 'builtin:Claude').wristRoll, .4);
  assert.equal(resolve('heart-photo', 'builtin:Claude').wristRoll, .4);
  assert.equal(resolve('heart-photo', 'Claude').wristRoll, undefined);
  assert.equal(resolve('heart-photo', 'builtin:Kimi').timeline.keyframes.length, 1);
  assert.throws(() => compilePerformance({ actions: { wave: { models: { Bad: 42 } } } }), /models/);
});

test('action lines use legacy defaults, global lines, and model overrides in order', () => {
  const fallback = ['旧配置台词'];
  const doubao = { modelKey: 'builtin:豆包' };
  const getWave = inputs => compilePerformance({ actions: inputs }).actions.wave;
  assert.deepEqual(actionDialogue(getWave({}), doubao, fallback).current, fallback);
  const initial = { wave: { dialogue: ['全局台词'], models: {
    'builtin:豆包': { dialogue: ['豆包台词'], wristRoll: .2 },
    'builtin:GPT': { dialogue: [] },
  } } };
  assert.deepEqual(actionDialogue(getWave(initial), doubao, fallback).current, ['豆包台词']);
  assert.deepEqual(actionDialogue(getWave(initial), { modelKey: 'builtin:GPT' }, fallback).current, []);
  const reset = mergePerformanceActions(initial, { wave: { models: { 'builtin:豆包': { dialogue: null } } } });
  const wave = getWave(reset);
  assert.deepEqual(actionDialogue(wave, doubao, fallback).current, ['全局台词']);
  assert.deepEqual(resolvePerformanceAction(wave, doubao).dialogue, ['全局台词']);
  assert.equal(resolvePerformanceAction(wave, doubao).wristRoll, .2);
  assert.throws(() => getWave({ wave: { models: { 'builtin:豆包': { dialogue: [' '] } } } }), /dialogue/);
});

test('a configured dance interpolates bone rotations and root motion and respects model compatibility', () => {
  const definitions = compilePerformance({ actions: { 'custom-step': {
    label: '自定义舞步', seconds: 4, category: 'dance',
    timeline: { fadeIn: 0, keyframes: [
      { at: 0, bones: { head: [0, 0, 0] }, root: [0, 0, 0, 0] },
      { at: .5, bones: { rightArm: [0, 0, 0, 1] } },
      { at: 1, bones: { head: [0, 90, 0] }, root: [.4, 0, 0, 360] },
    ] },
    models: { 'Example VRM': { timeline: { keyframes: [{ at: 0, bones: { head: [0, 0, 0] } }] } } },
  } } });
  assert.equal(describePerformance(definitions, model).actions['custom-step'].supported, false);
  assert.equal(describePerformance(definitions, { ...model, modelKey: 'Example VRM' }).actions['custom-step'].supported, true);
  const bones = new Map([['head', new Bone()], ['rightArm', new Bone()]]);
  const animation = createAnimationTimeline(definitions.actions['custom-step'].timeline, bones);
  const root = animation.apply(.5, .5, () => {});
  assert.deepEqual(root.toArray(), [.1, 0, 0, 90]);
  const expected = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 8);
  assert.ok(bones.get('head').quaternion.angleTo(expected) < 1e-6);
  assert.ok(bones.get('rightArm').quaternion.angleTo(new Quaternion()) < 1e-6);
  const frame = { at: .5, bones: { head: [0, 0, 0] } };
  assert.throws(() => compilePerformance({ actions: { wave: { timeline: { keyframes: [frame, frame] } } } }), /\.at/);
});

test('shipped motion profiles and configurable procedural curves share the same sampler', () => {
  const defaultCatalog = compilePerformance({});
  assert.equal(Object.keys(defaultCatalog.actions).length, 28);
  assert.ok(Object.values(defaultCatalog.actions).every(action => action.animation && action.motion));
  const patch = {
    'dance-side': { animation: { dance: { pose: { x: 'strength * 0.2' } } } },
    idle: { seconds: 4, animation: { signals: { look: '0.5 * sin(tau * progress)' } } },
    'pose-heart': { animation: { signals: { heart: 0 } }, models: {
      'builtin:Qwen': { animation: { signals: { heart: 'strength * 0.5' } } },
    } },
  };
  const catalog = compilePerformance({ actions: patch });
  const side = catalog.actions['dance-side'];
  const result = danceMotion(side.motion, .3, .5, 1, undefined, side.animation);
  assert.equal(result.x, .1);
  assert.ok(result.feet);
  assert.equal(catalog.actions.idle.seconds, 4);
  const base = catalog.actions['pose-heart'];
  const variant = resolvePerformanceAction(base, { modelKey: 'builtin:Qwen' });
  const sampleHead = action => {
    let head;
    compileAnimation(action.animation).sample({ strength: 1, sway: 0, gesture_tilt: 0 }, (bone, x, y, z) => {
      if (bone === 'head') head = z;
    });
    return head;
  };
  assert.equal(sampleHead(base), 0);
  assert.equal(sampleHead(variant), .07);
  assert.throws(() => compilePerformance({ actions: { wave: {
    animation: { signals: { wave: 'process.exit()' } },
  } } }), /曲线/);
  assert.throws(() => compilePerformance({ actions: { 'dance-side': {
    animation: { dance: { feet: { right: [[0, 0, 0]] } } },
  } } }), /程序动作配置/);
});

test('the current character and supported catalog drive input and reply actions', () => {
  const catalog = describePerformance(compilePerformance({}), model);
  assert.deepEqual(requestedPerformance('请星神，跳三段舞吧', '星神', catalog), { dance: { action: undefined, count: 3 } });
  assert.equal(requestedPerformance('别跳舞', '星神', catalog), undefined);
  assert.equal(requestedPerformance('别跳摆胯律动', '星神', catalog), undefined);
  assert.deepEqual(requestedPerformance('跳一段妖娆的舞', '星神', catalog), { dance: { action: 'dance-sway', count: 1 } });
  assert.deepEqual(requestedPerformance('给我表演两段手臂波浪', '星神', catalog), { dance: { action: 'dance-arm-wave', count: 2 } });
  assert.deepEqual(requestedPerformance('跳一段交替抬膝', '星神', catalog), { dance: { action: 'dance-knee-lift', count: 1 } });
  assert.deepEqual(doubaoReplyPerformance('我现在跳一段回眸转身。', '星神', catalog), { action: 'dance-twist' });
  assert.deepEqual(replyPerformance('我来手臂波浪。', catalog), { speech: '我来手臂波浪。', action: 'dance-arm-wave' });
  assert.deepEqual(requestedPerformance('挥手', '星神', catalog), { action: 'wave' });
  assert.deepEqual(replyPerformance('嗨！\n[[va action=wave expression=smile]]', catalog),
    { speech: '嗨！', action: 'wave', expression: 'smile' });
  assert.deepEqual(replyPerformance('我来挥手。', catalog), { speech: '我来挥手。', action: 'wave' });
  assert.deepEqual(replyPerformance('“我来挥手”。', catalog), { speech: '“我来挥手”。' });
  assert.equal(requestsSelfie('请星神，发一张自拍吧', '星神'), true);
  assert.equal(requestsSelfie('“发一张自拍”是什么意思？', '星神'), false);
  const prompt = chatPerformancePrompt({ name: '星神', prompt: '喜欢打招呼' }, catalog, '请用 {{name}} 自称');
  assert.match(prompt, /角色名是 "星神"。这条身份说明优先于会话里的旧角色设定。/u);
  assert.match(prompt, /默认用「你」称呼用户/u);
  assert.match(prompt, /请用 星神 自称/);
  assert.match(prompt, /dance-spin（转身亮相）/);
  assert.match(prompt, /自拍成功后只交付图片/);
  assert.match(prompt, /调用 `va_perform`/);
  assert.match(prompt, /禁止输出 VA 动作标记/);
  assert.match(prompt, /回复的第一句先写结果/u);
  const shared = language => chatPerformancePrompt({ name: 'Luna' }, catalog, '', 'text', language, { sharedSession: true });
  assert.match(shared('zh-CN'), /每人一次.*台词已排队/u);
  assert.match(shared('en'), /every invited avatar once.*queues playback/u);
  assert.match(shared('zh-CN'), /VA management.*va_profile_open.*va_profile_close.*最后退出旧主角色/u);
  assert.match(shared('en'), /VA management.*Close the old host last/u);
  assert.doesNotMatch(prompt, /台词已排队/u);
  assert.doesNotMatch(chatPerformancePrompt({ name: '星神', prompt: '' }, catalog, '', 'text', 'zh', { outcomeFirst: false }), /回复的第一句先写结果/u);
  assert.doesNotMatch(prompt, /\[\[va /u);
  const saved = chatPerformancePrompt({ name: '星神', prompt: [
    '先简短回答。',
    '- 用 `va act talk-natural --say "你好呀！"` 边说话边做动作。',
    '- 用 `va express smile` 换表情，用 `va say "你好呀！"` 朗读。',
  ].join('\n') }, catalog);
  assert.match(saved, /先简短回答/);
  assert.match(saved, /只写进最终回复正文/);
  assert.doesNotMatch(saved, /--say/u);
  assert.doesNotMatch(saved, /va say "你好呀！"/u);
  const voicePrompt = chatPerformancePrompt({ name: '星神' }, catalog, '', 'voice');
  assert.match(voicePrompt, /用自然语言表达本轮主动表演的意图/);
});

test('dance requests are validated against the catalog and the dance queue before spending an agent round-trip', () => {
  const catalog = describePerformance(compilePerformance({}), model);
  const withoutDances = describePerformance(compilePerformance({}), { ...model, motions: ['wave'] });
  const clipped = describePerformance(compilePerformance({ actions: {
    'spin-dance': { label: '旋转舞', clip: 'SpinDance', seconds: 2, category: 'dance' },
  } }), model);
  assert.equal(danceRequestProblem({ action: undefined, count: 4 }, catalog, 0), undefined);
  assert.equal(danceRequestProblem({ action: 'dance-spin', count: 2 }, catalog, 2), undefined);
  assert.equal(danceRequestProblem({ action: undefined, count: 1 }, withoutDances, 0)?.code, 'MODEL_ACTION');
  assert.equal(danceRequestProblem({ action: 'dance-spin', count: 1 }, withoutDances, 0)?.code, 'MODEL_ACTION');
  assert.equal(danceRequestProblem({ action: 'spin-dance', count: 1 }, clipped, 0)?.code, 'MODEL_ACTION');
  assert.equal(danceRequestProblem({ action: 'dance-spin', count: 1 }, catalog, 4)?.code, 'BUSY');
  assert.equal(danceRequestProblem({ action: undefined, count: 1 }, catalog, 4)?.code, 'BUSY');
  assert.equal(danceRequestProblem(undefined, catalog, 0), undefined);
});

test('the role editor includes CLI examples and expands custom commands for the active model', () => {
  const rolePrompt = createRolePrompt('你是 {{name}}。', '喜欢讲故事。');
  assert.match(rolePrompt, /va act dance-side/);
  assert.match(rolePrompt, /va selfie --out/);
  const custom = compilePerformance({ actions: {
    'little-wave': { label: '轻轻挥手', motion: 'wave', seconds: 2 },
    'full-spin': { label: '转身动画', clip: 'FullSpin', seconds: 2 },
  } });
  const catalog = describePerformance(custom, model);
  const prompt = chatPerformancePrompt({ name: '雪雪', prompt: rolePrompt }, catalog);
  assert.match(prompt, /你是 雪雪。/);
  assert.match(prompt, /喜欢讲故事/);
  assert.match(prompt, /va act little-wave/);
  assert.match(prompt, /va express smile/);
  assert.doesNotMatch(prompt, /va act full-spin|\{\{actionCommands\}\}/);
  assert.equal(prompt.split('当前模型可用动作').length, 2);
});

test('shared avatar rules accompany both prompt styles without overwriting saved personas', () => {
  const catalog = describePerformance(compilePerformance({}), model);
  const custom = { name: '小蝶', prompt: '{{name}}说话轻快，喜欢猜谜。' };
  for (const style of ['text', 'voice']) {
    const prompt = chatPerformancePrompt(custom, catalog, '', style);
    assert.match(prompt, /同一个会话可以控制多个 VA 角色。每轮以 VA 本次指定的角色和编号为准/);
    assert.match(prompt, /独立的人设、性格和说话风格/);
    assert.match(prompt, /其他角色保持安静。仅仅提到其他角色的名字不算邀请/);
    assert.match(prompt, /只有用户明确要求多个角色互动时，才分别控制受邀角色/);
    assert.match(prompt, /小蝶说话轻快，喜欢猜谜/);
    const next = chatPerformancePrompt({ name: 'Luna', prompt: createRolePrompt() }, catalog, '', style, 'en');
    assert.match(next, /One session can control multiple VA avatars/);
    assert.match(next, /Other avatars stay quiet/);
    assert.match(next, /Only when the user explicitly asks multiple avatars to interact/);
    assert.doesNotMatch(next, /小蝶|猜谜|\p{Script=Han}/u);
  }
  assert.equal(custom.prompt, '{{name}}说话轻快，喜欢猜谜。');
});

test('Doubao call prompts list the current model’s dances and expressions in natural language', () => {
  const catalog = describePerformance(compilePerformance({}), model);
  const character = { name: '雪雪', prompt: createRolePrompt('你是 {{name}}。', '执行 `some-shell-script`。') };
  const prompt = doubaoVoicePrompt(character, catalog);
  assert.match(prompt, /有一个叫「雪雪」的身体/);
  assert.match(prompt, /舞步有经典律动、侧步摇摆、转身亮相、弹跳挥手/);
  assert.match(prompt, /表情有平静、微笑/);
  assert.match(prompt, /我现在跳一段侧步摇摆/);
  assert.doesNotMatch(prompt, /va act|dance-side|some-shell-script|\n/);
  const gesturesOnly = describePerformance(compilePerformance({}), { ...model, motions: ['wave'] });
  assert.doesNotMatch(doubaoVoicePrompt(character, gesturesOnly), /舞步|跳一段/);
  const staticPrompt = doubaoVoicePrompt(character, { actions: {}, supportedExpressions: [], expressions: {} });
  assert.doesNotMatch(staticPrompt, /舞步有|动作有|表情有/);
});

test('English prompts localize shipped text while preserving custom persona and command IDs', () => {
  const catalog = describePerformance(compilePerformance({}), model);
  const role = createRolePrompt();
  const englishRole = localizeRolePrompt(role, 'en');
  assert.match(englishRole, /You are \{\{name\}\}/u);
  assert.match(englishRole, /Control the desktop avatar from the CLI/u);
  assert.equal(localizeRolePrompt(englishRole, 'zh-CN'), role);

  const character = { name: 'Nova', prompt: role };
  const prompt = chatPerformancePrompt(character, catalog, '', 'text', 'en');
  assert.match(prompt, /Your current VA desktop avatar name is "Nova"/u);
  assert.match(prompt, /dance-side \(Side-step sway\) · va act dance-side/u);
  assert.match(prompt, /smile \(Smile\) · va express smile/u);
  assert.match(prompt, /Reply in English for this turn/u);
  assert.doesNotMatch(prompt, /\p{Script=Han}|\{\{actionCommands\}\}/u);

  const custom = { ...character, prompt: '自定义人设。\r\n\r\n' + role };
  const customPrompt = chatPerformancePrompt(custom, catalog, '', 'voice', 'en');
  assert.ok(customPrompt.includes('自定义人设。\r\n\r\nYou are Nova'));
  assert.doesNotMatch(customPrompt, /默认用简体中文/u);
  const call = doubaoVoicePrompt(custom, catalog, 'en');
  assert.match(call, /I’ll do the Side-step sway dance/u);
  assert.match(call, /Reply in English for this turn/u);
  assert.doesNotMatch(call, /va act|dance-side|\p{Script=Han}/u);
});

test('English requests and spoken commitments still perform supported actions', () => {
  const catalog = describePerformance(compilePerformance({}), model);
  assert.deepEqual(requestedPerformance('Could you wave?', 'Nova', catalog), { action: 'wave' });
  assert.equal(doubaoReplyPerformance('Sure, I’ll do the Side-step sway dance.', 'Nova', catalog).action, 'dance-side');
  assert.equal(doubaoReplyPerformance("I'll smile.", 'Nova', catalog).expression, 'smile');
  assert.equal(replyPerformance("I'll wave. I'll be right here.", catalog).action, 'wave');
  for (const line of ['I will not wave.', 'The note says “I’ll wave.”', 'I might wave later.',
    'I’ll wave, but not yet.', 'I’ll dance, if you’d like.', 'If you’d like, I’ll dance.',
    'I’ll wave,\nbut only when you ask.', 'I’ll wave?', 'Here comes a dance!']) {
    assert.deepEqual(replyPerformance(line, catalog), { speech: line });
    const caption = doubaoReplyPerformance(line, 'Nova', catalog);
    assert.equal(caption.action ?? caption.expression, undefined);
  }
});

test('Doubao’s spoken commitments select a supported dance or facial expression', () => {
  const catalog = describePerformance(compilePerformance({}), model);
  const parse = caption => doubaoReplyPerformance(caption, '月光', catalog);
  assert.equal(parse('好呀，那我现在就用 “月光” 身体跳起来～先抬抬左手，再迈小碎步。').action, 'dance-side');
  assert.equal(parse('那我现在就用月光身体跳起来先抬抬左手').action, 'dance-side');
  assert.equal(parse('我现在跳一段转身亮相吧。').action, 'dance-spin');
  assert.equal(parse('那我让 “月光” 身体露出一个弯弯的笑眼，嘴角微微上扬。').expression, 'smile');
  assert.equal(parse('我现在挥手。').action, 'wave');
  assert.equal(parse('那我不跳舞了。').action, undefined);
  assert.equal(parse('她说「我现在就跳舞」。').action, undefined);
  assert.equal(parse('你来跳一段舞吧。').action, undefined);
  assert.equal(parse('我教你跳舞。').action, undefined);
  const noSideStep = describePerformance(compilePerformance({}), { ...model, motions: ['dance-spin'] });
  assert.equal(doubaoReplyPerformance('我这就跳起来。', '月光', noSideStep).action, 'dance-spin');
});

test('mouth follows audio when available and text timing otherwise', () => {
  let level = 0;
  const audio = createSpeechMotion('你好', 'lively', 2, () => level);
  assert.equal(audio(.5).open, 0);
  level = .7;
  assert.ok(audio(.5).open > 0);
  assert.equal(audio(2).open, 0);
  const natural = createSpeechMotion('你好', 'natural', 2);
  const lively = createSpeechMotion('你好', 'lively', 2);
  assert.ok(natural(.5).open > 0);
  assert.ok(lively(.5).hand > natural(.5).hand);
  assert.equal(textSpeechDuration('短句'), 2100);
  assert.equal(textSpeechDuration('长'.repeat(200)), 12_000);
});

test('sound peaks change the mouth while body gestures keep their own rhythm', () => {
  let level = 0;
  const sample = createSpeechMotion('我在这里，听你说。', 'lively', 3, () => level);
  const { open: closed, round: _closedRound, ...quietPose } = sample(1);
  level = .95;
  const { open, round, ...loudPose } = sample(1);
  assert.equal(closed, 0);
  assert.ok(open > .45 && open < .7);
  assert.ok(round > 0);
  assert.deepEqual(quietPose, loudPose);
  const oneFrame = smoothMouthWeight(0, open, 1 / 60);
  const afterPause = smoothMouthWeight(oneFrame, 0, 1 / 60);
  assert.ok(oneFrame > 0 && oneFrame < open / 3);
  assert.ok(afterPause > 0 && afterPause < oneFrame);
});

test('smiles stay closed when quiet and blend with speech without stacking jaw openings', () => {
  const quiet = { open: 0, round: 0 };
  const talking = { open: .56, round: .28 };
  assert.deepEqual(blendMouthMotion(quiet, 0, 0, true), { ...quiet, smile: 1 });
  assert.deepEqual(blendMouthMotion(talking, 0, 0, false), { ...talking, smile: 1 });
  const laughing = blendMouthMotion(quiet, 1, 1, true);
  assert.ok(laughing.open > 0 && laughing.open < .14);
  const overlap = blendMouthMotion(talking, 1, 1, true);
  assert.ok(overlap.open < talking.open && overlap.smile < 1);
  assert.equal(overlap.round / overlap.open, talking.round / talking.open);
});

test('dance steps have bounded lift and movement while the spin still completes a full turn', () => {
  const dt = .01;
  for (const action of ['dance', ...danceActions]) {
    for (let time = dt; time < actions[action].seconds; time += dt) {
      const pose = danceMotion(action, time, 1);
      const previous = danceMotion(action, time - dt, 1);
      assert.ok(Math.abs(pose.x - previous.x) / dt < 3, action);
      assert.ok(Math.abs(pose.y - previous.y) / dt < 1.6, action);
      assert.ok(Math.abs(pose.yaw - previous.yaw) / dt < 2.2, action);
      for (const [joint, axes] of Object.entries(pose.offsets ?? {})) {
        for (const [axis, angle] of axes.entries()) {
          assert.ok(Math.abs(angle) <= 1, `${action} ${joint}`);
          assert.ok(Math.abs(angle - previous.offsets[joint][axis]) / dt < 2, `${action} ${joint}`);
        }
      }
    }
  }
  assert.ok(danceMotion('dance-bounce', .25, 1).y > .22);
  assert.equal(danceMotion('dance-spin', actions['dance-spin'].seconds, 1).yaw, Math.PI * 2);
  assert.ok(Math.abs(danceMotion('dance-sway', .5, 1).offsets.hips[2]) > .15);
  const armWave = danceMotion('dance-arm-wave', .5, 1);
  assert.ok(Math.abs(armWave.offsets.rightWrist[2] + armWave.offsets.leftWrist[2]) > .2);
  assert.ok(Math.abs(danceMotion('dance-twist', 1, 1).yaw) > .9);
});

test('full-body dances move one foot at a time and land on the beat', () => {
  const routines = [['dance-step-touch', .45, 0, -.1425], ['dance-knee-lift', .4, 1, .1425], ['dance-front-back', .45, 2, .165]];
  for (const [motion, beat, axis, firstStep] of routines) {
    const mid = danceMotion(motion, beat / 2, 1).feet;
    assert.ok(mid.right[1] > .03, motion);
    assert.equal(mid.left[1], 0, motion);
    const contact = danceMotion(motion, beat, 1).feet;
    assert.equal(contact.right[axis], firstStep);
    assert.equal(contact.left[1], 0);
    const finish = danceMotion(motion, actions[motion].seconds, 1).feet;
    assert.ok([...finish.right, ...finish.left].every(value => Math.abs(value) < 1e-7), motion);
  }
  const rightKnee = danceMotion('dance-knee-lift', .4, 1);
  const leftKnee = danceMotion('dance-knee-lift', 1.2, 1);
  assert.ok(rightKnee.feet.shift > 0 && leftKnee.feet.shift < 0);
  assert.ok(rightKnee.offsets.leftArm[1] < 0 && leftKnee.offsets.rightArm[1] > 0);
  assert.ok(rightKnee.feet.sink < .025 && leftKnee.feet.sink < .025);
  assert.ok(danceMotion('dance-front-back', .45, 1).feet.advance > 0);
  const sideStep = danceMotion('dance-side', .225, 1).feet;
  assert.ok(sideStep.right[0] < 0 && sideStep.right[1] > 0);
  assert.deepEqual(sideStep.left, [0, 0, 0, 0]);
});

test('a planted ankle stays put as the pelvis shifts and the other leg takes a step', () => {
  const body = new Group();
  const rig = {};
  for (const [side, sign] of [['right', -1], ['left', 1]]) {
    const hip = new Bone();
    hip.position.set(sign * .22, 2, 0);
    const knee = new Bone();
    const ankle = new Bone();
    knee.position.y = ankle.position.y = -1;
    body.add(hip);
    hip.add(knee);
    knee.add(ankle);
    Object.assign(rig, { [side + 'Leg']: hip, [side + 'Knee']: knee, [side + 'Foot']: ankle });
  }
  const leftAnchor = rig.leftFoot.getWorldPosition(new Vector3());
  const rightAnchor = rig.rightFoot.getWorldPosition(new Vector3());
  const steps = createFootwork(rig, body);
  body.position.set(.16, -.10, 0);
  body.rotation.y = -.07;
  steps.apply({ left: [0, 0, 0, 0], right: [-.08, .12, .16, .12] });
  const expected = rightAnchor.add(new Vector3(-.08, .12, .16).multiplyScalar(steps.legLength));
  assert.ok(rig.leftFoot.getWorldPosition(new Vector3()).distanceTo(leftAnchor) < 1e-6);
  assert.ok(rig.leftFoot.getWorldQuaternion(new Quaternion()).angleTo(new Quaternion()) < 1e-6);
  assert.ok(rig.rightFoot.getWorldPosition(new Vector3()).distanceTo(expected) < 1e-6);
  assert.ok(rig.rightKnee.getWorldPosition(new Vector3()).z > .4);
  assert.equal(createFootwork({ ...rig, rightFoot: undefined }, body), undefined);
});

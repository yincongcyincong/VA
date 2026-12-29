import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSpeechCache } from '../desktop/speech-cache.js';
import { createSystemVoiceCatalog, parseMacVoices, displayDialogue, speechSegments, splitReplySpeech } from '../desktop/speech.js';
import { createSpeechMotion, speakingPreset, textSpeechDuration } from '../desktop/speech-motion.js';
import { dialoguePages } from '../desktop/dialogue-text.js';

test('spoken dialogue excludes VA instructions and image payloads while retaining the surrounding prose', () => {
  const command = '[[va action=idle-look expression=neutral]]';
  assert.equal(displayDialogue([
    '给你看看今天的造型。',
    '![自拍](sandbox:/tmp/VA%20pose(1).png)',
    '[打开照片](attachment:/selfie.webp?download=1)',
    '<img src="data:image/png;base64,abcd" alt="自拍">',
    'data:image/png;base64,abcd',
    '/tmp/VA pose.png',
    '`' + command + '`',
    '这张是刚拍的。' + command,
  ].join('\n')).split('\n').filter(Boolean).join('\n'), '给你看看今天的造型。\n这张是刚拍的。');
  assert.equal(displayDialogue('![自拍](data:image/png;base64,' + 'a'.repeat(400)), '');
  assert.equal(displayDialogue('照片拍好了。[操作指南](https://example.com/help)'), '照片拍好了。操作指南');
});

test('spoken dialogue retains Markdown text without heading, emphasis, list, table or code delimiters', () => {
  assert.equal(displayDialogue([
    '# 设置指南',
    '',
    '> **先试 _本机音色_**，~~原方案~~可以先放一放。',
    '> 1. [x] 打开设置。',
    '> 2. 查看[操作指南][guide]。',
    '',
    '---',
    '',
    '| 设置 | 状态 |',
    '| --- | --- |',
    '| **朗读** | 开启 |',
    '',
    '```bash',
    'va status',
    '```',
    '',
    '行内 `a_b`，等式 2 * 3，字面量 \\#。',
    '',
    '[guide]: https://example.com/help',
  ].join('\n')), [
    '设置指南',
    '先试 本机音色，原方案可以先放一放。',
    '打开设置。',
    '查看操作指南。',
    '设置，状态',
    '朗读，开启',
    'va status',
    '行内 a_b，等式 2 * 3，字面量 #。',
  ].join('\n'));
});

test('subtitle pages keep combined emoji intact and leave room for explicit line breaks', () => {
  const emoji = '🧑🏽‍🚀';
  const face = '(๑•̀ᴗ•́)و';
  const firstLine = '星'.repeat(52);
  assert.deepEqual(dialoguePages(firstLine + emoji + face), [firstLine, emoji + face]);
  const multiline = Array.from({ length: 9 }, () => emoji).join('\n');
  const pages = dialoguePages(multiline);
  assert.ok(pages.every(page => page.split('\n').length <= 4));
  assert.equal(pages.join('\n'), multiline);
  assert.deepEqual(dialoguePages(emoji), [emoji]);
});

test('splitting a long spoken reply does not separate emoji across performances', () => {
  const emoji = '🧑🏽‍🚀';
  const text = '星'.repeat(298);
  assert.deepEqual(splitReplySpeech(text + emoji + '你好'), [text, emoji + '你好']);
});

test('long dialogue segments follow sentence punctuation and keep numbers and emoji together', () => {
  const first = '好呀。我们先确认一下，读数现在是 3.14。';
  const second = '然后继续处理第二个步骤，完成后给你看结果！';
  const third = '最后用一个表情收尾，看看显示是否正常 🧑🏽‍🚀。';
  const text = first + second + third;
  assert.deepEqual(speechSegments(text, text), [
    { text: first, spokenText: first },
    { text: second, spokenText: second },
    { text: third, spokenText: '最后用一个表情收尾，看看显示是否正常。' },
  ]);
  assert.deepEqual(speechSegments(text, ''), [{ text, spokenText: '' }]);
  assert.deepEqual(speechSegments('✨', '✨'), [{ text: '✨', spokenText: '' }]);
  assert.deepEqual(speechSegments('第一句。第二句。', '第一句。第二句。'),
    [{ text: '第一句。第二句。', spokenText: '第一句。第二句。' }]);
});

test('synthesis omits emoji glyphs, emoji codes and emoticons while preserving the displayed text', () => {
  const caption = '收到 👩🏽‍💻🇨🇳1️⃣ &#x1F602; :party_parrot: <a:clap:42> (๑•̀ᴗ•́)و ;-)。VA 2.1，时间 12:30。';
  assert.deepEqual(speechSegments(caption, displayDialogue(caption)), [{ text: caption, spokenText: '收到。VA 2.1，时间 12:30。' }]);
  const emojiOnly = ':thumbsup: 👋🏽 (￣▽￣) ✨';
  assert.deepEqual(speechSegments(emojiOnly, displayDialogue(emojiOnly)), [{ text: emojiOnly, spokenText: '' }]);
  const technical = '(x^2) (ω sin x) 8) 播放 VA。';
  assert.deepEqual(speechSegments(technical, displayDialogue(technical)), [{ text: technical, spokenText: technical }]);
});

test('an opening clause can start synthesis before the rest of a medium-length reply', () => {
  const opening = '你先把头盔和护目镜戴好，';
  const rest = '我们再沿着刚才确认过的路线一起出发。';
  const text = opening + rest;
  assert.deepEqual(speechSegments(text, text), [
    { text: opening, spokenText: opening },
    { text: rest, spokenText: rest },
  ]);
  const withoutPause = '请先输入编号1,234,567并核对屏幕上显示出来的所有数字。';
  assert.deepEqual(speechSegments(withoutPause, withoutPause), [{ text: withoutPause, spokenText: withoutPause }]);
});

test('macOS voice listing keeps the exact names accepted by say', () => {
  assert.deepEqual(parseMacVoices([
    'Tingting             zh_CN    # 你好',
    'Flo (中文（中国大陆）)     zh_CN    # 你好',
    'Samantha    en_US    # Hello',
    'invalid line',
  ].join('\n')), [
    { name: 'Tingting', language: 'zh-CN' },
    { name: 'Flo (中文（中国大陆）)', language: 'zh-CN' },
    { name: 'Samantha', language: 'en-US' },
  ]);
});

test('system voices remain available during refresh and survive failures and restarts', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'va-voice-catalog-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const path = join(folder, 'system-voices.json');
  const first = [{ name: 'Tingting', language: 'zh-CN' }];
  const next = [...first, { name: 'Samantha', language: 'en-US' }];
  const seeded = createSystemVoiceCatalog(path, { scan: async () => first });
  assert.deepEqual(await seeded.cached(), []);
  await seeded.refresh();

  const scan = Promise.withResolvers();
  const catalog = createSystemVoiceCatalog(path, { scan: () => scan.promise });
  const pending = catalog.refresh();
  assert.equal(catalog.refresh(), pending);
  assert.deepEqual(await catalog.cached(), first);
  scan.resolve(next);
  assert.deepEqual(await pending, next);

  const failed = createSystemVoiceCatalog(path, { scan: async () => { throw new Error('timeout'); } });
  await assert.rejects(failed.refresh(), /timeout/);
  assert.deepEqual(await failed.cached(), next);
  const empty = createSystemVoiceCatalog(path, { scan: async () => [] });
  await assert.rejects(empty.refresh(), { code: 'VOICE_LIST_EMPTY' });
  assert.deepEqual(await createSystemVoiceCatalog(path).cached(), next);
});

test('identical synthesis is reused while switching voice or prosody synthesizes again', async () => {
  const cache = createSpeechCache({ maxEntries: 2, maxBytes: 8 });
  const { signal } = new AbortController();
  let synthesized = 0;
  const request = (voice, style) => cache.get('你好', ['system', voice, style], signal, async () => {
    return Buffer.alloc(4, ++synthesized);
  });
  assert.equal((await request('Tingting', 'natural')).cached, false);
  assert.deepEqual(await request('Tingting', 'natural'), { audio: Buffer.alloc(4, 1), cached: true });
  assert.equal((await request('Sandy', 'natural')).cached, false);
  assert.equal((await request('Tingting', 'natural')).cached, true);
  assert.equal((await request('Tingting', 'thoughtful')).cached, false);
  assert.equal((await request('Sandy', 'natural')).cached, false);
  assert.equal(synthesized, 4);
});

test('canceled or failed synthesis does not replace fresh audio', async () => {
  const cache = createSpeechCache();
  const settings = ['system', 'Tingting', 'natural'];
  const controller = new AbortController();
  const fresh = Buffer.from('audio');
  await assert.rejects(cache.get('你好', settings, controller.signal, async () => {
    controller.abort();
    return fresh;
  }), { name: 'AbortError' });
  const { signal } = new AbortController();
  await assert.rejects(cache.get('你好', settings, signal, async () => { throw new Error('failed'); }), /failed/);
  assert.deepEqual(await cache.get('你好', settings, signal, async () => fresh), { audio: fresh, cached: false });
});

test('speaking styles change both visible movement and prosody', () => {
  const line = '这是一句方便比较不同说话风格和朗读速度的测试台词。';
  assert.ok(textSpeechDuration(line, 'lively') < textSpeechDuration(line, 'natural'));
  assert.ok(textSpeechDuration(line, 'thoughtful') > textSpeechDuration(line, 'natural'));
  assert.ok(speakingPreset('thoughtful').volume < speakingPreset('dramatic').volume);
  const thoughtful = createSpeechMotion(line, 'thoughtful', 4)(1.1);
  const dramatic = createSpeechMotion(line, 'dramatic', 4)(1.1);
  assert.ok(dramatic.oppositeHand > thoughtful.oppositeHand);
  assert.ok(thoughtful.tilt > .12);
});

test('ZipVoice starts at a short Chinese clause without adding server requests or splitting numbers', () => {
  const first = '今天的天气很不错，';
  const rest = '我们可以一起去公园走走顺便看看湖边的风景。';
  const text = first + rest;
  assert.deepEqual(speechSegments(text, text, 'zipvoice'), [
    { text: first, spokenText: first }, { text: rest, spokenText: rest },
  ]);
  for (const provider of ['cosyvoice2', 'gpt-sovits', 'system']) {
    assert.deepEqual(speechSegments(text, text, provider), [{ text, spokenText: text }]);
  }
  for (const line of ['今天的天气很不错，去走走吧。', '请确认这笔费用是1,234,567元并核对金额。',
    first + '我们可以一起去公园走走顺便看看湖边的风景再去附近的商店买些水果。']) {
    assert.deepEqual(speechSegments(line, line, 'zipvoice'), [{ text: line, spokenText: line }]);
  }
});

test('only matching final speech can consume pending audio and its buffered prefix', async () => {
  const cache = createSpeechCache();
  const prefetch = new AbortController();
  const signal = new AbortController().signal;
  const release = Promise.withResolvers();
  const pending = cache.get('第一句。', ['voice'], prefetch.signal, async receive => {
    receive(Buffer.from('A'), 24000);
    await release.promise;
    receive(Buffer.from('B'), 24000);
    return Buffer.from('AB');
  }, prefetch);
  for (const [text, name] of [['变了。', 'voice'], ['第一句。', 'other']]) {
    const result = await cache.get(text, [name], signal, async () => Buffer.from('new'));
    assert.equal(result.audio.toString(), 'new');
  }
  const heard = [];
  const playback = cache.get('第一句。', ['voice'], signal, assert.fail, undefined, pcm => heard.push(pcm.toString()));
  assert.deepEqual(heard, ['A']);
  release.resolve();
  await pending;
  assert.equal((await playback).audio.toString(), 'AB');
  assert.deepEqual(heard, ['A', 'B']);
});

test('late preparation reuses active playback synthesis and canceled work cannot replace a new round', async () => {
  const cache = createSpeechCache();
  const active = new AbortController();
  const late = new AbortController();
  const gate = Promise.withResolvers();
  const playback = cache.get('重复', ['same'], active.signal, () => gate.promise);
  const warm = cache.get('重复', ['same'], late.signal, assert.fail, late);
  gate.resolve(Buffer.from('shared'));
  assert.deepEqual(await warm, await playback);

  const stale = new AbortController(), next = new AbortController();
  const oldAudio = Promise.withResolvers(), newAudio = Promise.withResolvers();
  const old = cache.get('下一句', [], stale.signal, () => oldAudio.promise, stale);
  stale.abort();
  const current = cache.get('下一句', [], next.signal, () => newAudio.promise, next);
  oldAudio.resolve(Buffer.from('old'));
  await assert.rejects(old, { name:'AbortError' });
  const heard = cache.get('下一句', [], active.signal, assert.fail);
  newAudio.resolve(Buffer.from('new'));
  assert.equal((await heard).audio.toString(), 'new');
  await current;
});

test('failed prefetch is retried only before any sound has played', async () => {
  for (const audible of [false, true]) {
    const cache = createSpeechCache();
    const prefetch = new AbortController();
    const pending = cache.get('测试', [], prefetch.signal, async receive => {
      if (audible) receive(Buffer.from('prefix'), 24000);
      throw new Error('interrupted');
    }, prefetch);
    const playback = cache.get('测试', [], new AbortController().signal, async () => Buffer.from('retry'), undefined, () => {});
    await assert.rejects(pending, /interrupted/);
    if (audible) await assert.rejects(playback, /interrupted/);
    else assert.equal((await playback).audio.toString(), 'retry');
  }
});

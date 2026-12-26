import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnnouncer, replySummary } from '../desktop/announcements.js';
import { classifyPresence } from '../desktop/presence.js';

function announcer(active = false, meeting = false, settings = {}) {
  const delivered = [];
  let flush;
  const state = { active, meeting };
  const instance = createAnnouncer({
    presence: () => ({ focused: state.active, meeting: state.meeting }),
    options: () => settings,
    label: provider => ({ codex: 'Codex', claude: 'Claude' })[provider],
    format: { reply: (agent, summary) => `${agent}：${summary}`, waiting: agent => `${agent} 在等你确认。` },
    deliver: item => delivered.push(item),
    timeout: callback => { flush = callback; return {}; },
    cancel: () => { flush = undefined; },
  });
  return { instance, delivered, state, flush: () => flush?.() ?? Promise.resolve() };
}

test('reply summary keeps only the first sentence without markdown', () => {
  assert.equal(replySummary('**测试全部通过**。改了 3 个文件，详情见会话。'), '测试全部通过。');
  assert.equal(replySummary('```js\nx()\n```\n结论：通过。'), '结论：通过。');
  assert.equal(replySummary('2 failing in payments. See chat for details.'), '2 failing in payments.');
});

test('an idle user hears one outcome line with the reply action', async () => {
  const { instance, delivered, flush } = announcer(false);
  instance.reply({ speech: '测试通过。细节在会话里。', action: 'happy' }, { provider: 'codex', scope: 'codex:a' });
  await flush();
  assert.deepEqual(delivered, [{ speech: 'Codex：测试通过。', readAloud: true,
    effect: { action: 'happy', expression: undefined, dance: undefined, scope: 'codex:a' } }]);
});

test('an active user gets a silent bubble and a nod', async () => {
  const { instance, delivered, flush } = announcer(true);
  instance.reply({ speech: '测试通过。细节在会话里。' }, { provider: 'codex', scope: 'codex:a' });
  await flush();
  assert.deepEqual(delivered, [{ speech: '测试通过。细节在会话里。', readAloud: false,
    effect: { action: 'nod', expression: undefined, scope: 'codex:a' } }]);
});

test('a blocked agent is announced once even while the user is active', async () => {
  const { instance, delivered, flush } = announcer(true);
  const session = { provider: 'claude', scope: 'claude:b', speakReplies: true };
  instance.activity('waiting', session);
  instance.activity('waiting', session);
  await flush();
  instance.activity('waiting', session);
  await flush();
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].speech, 'Claude 在等你确认。');
  assert.equal(delivered[0].readAloud, true);
  instance.activity('thinking', session);
  instance.activity('waiting', session);
  await flush();
  assert.equal(delivered.length, 2);
});

test('waiting is silent when the session does not read replies aloud', async () => {
  const { instance, delivered, flush } = announcer(false);
  instance.activity('waiting', { provider: 'claude', scope: 'claude:b', speakReplies: false });
  await flush();
  assert.deepEqual(delivered, []);
});

test('replies finishing close together merge into one line', async () => {
  const { instance, delivered, flush } = announcer(false);
  instance.reply({ speech: '测试通过。' }, { provider: 'codex', scope: 'codex:a' });
  instance.reply({ speech: '审查完成。' }, { provider: 'claude', scope: 'claude:b' });
  await flush();
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].speech, 'Codex：测试通过。 Claude：审查完成。');
  assert.equal(delivered[0].effect.scope, undefined);
});

test('removing a session drops its pending announcement', async () => {
  const { instance, delivered, flush } = announcer(false);
  instance.reply({ speech: '测试通过。' }, { provider: 'codex', scope: 'codex:a' });
  instance.remove(['codex:a']);
  await flush();
  assert.deepEqual(delivered, []);
});

test('nothing is spoken during a meeting, even a blocked agent', async () => {
  const { instance, delivered, flush } = announcer(false, true);
  instance.reply({ speech: '测试通过。细节在会话里。' }, { provider: 'codex', scope: 'codex:a' });
  instance.activity('waiting', { provider: 'claude', scope: 'claude:b', speakReplies: true });
  await flush();
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].readAloud, false);
  assert.equal(delivered[0].effect.action, undefined);
  assert.equal(delivered[0].speech, 'Codex：测试通过。 Claude 在等你确认。');
});

test('full narration reads each reply whole and separately', async () => {
  const { instance, delivered, flush } = announcer(false);
  instance.reply({ speech: '测试通过。细节在会话里。' }, { provider: 'codex', scope: 'codex:a', replyNarration: 'full' });
  instance.reply({ speech: '审查完成。没有问题。' }, { provider: 'claude', scope: 'claude:b', replyNarration: 'full' });
  await flush();
  assert.deepEqual(delivered.map(item => [item.speech, item.readAloud, item.effect.scope]), [
    ['测试通过。细节在会话里。', true, 'codex:a'], ['审查完成。没有问题。', true, 'claude:b']]);
});

test('clearing during a presence check drops the batch', async () => {
  const delivered = [];
  let release;
  let flush;
  const instance = createAnnouncer({
    presence: () => new Promise(resolve => { release = resolve; }),
    label: () => 'Codex', format: { reply: (agent, summary) => summary, waiting: () => '' },
    deliver: item => delivered.push(item), timeout: callback => { flush = callback; return {}; }, cancel: () => {},
  });
  assert.equal(instance.hasPending(), false);
  instance.reply({ speech: '测试通过。' }, { provider: 'codex', scope: 'codex:a' });
  assert.equal(instance.hasPending(), true);
  const done = flush();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(instance.hasPending(), true);
  instance.clear();
  release({});
  await done;
  assert.equal(instance.hasPending(), false);
  assert.deepEqual(delivered, []);
});

test('presence treats another app on the mic or a meeting app in front as a meeting', () => {
  assert.equal(classifyPresence({ microphoneInUse: true, microphoneExact: true, frontApp: 'com.apple.Safari' }, { ownMicrophone: true }).meeting, true);
  assert.equal(classifyPresence({ microphoneInUse: true, microphoneExact: false }, { ownMicrophone: true }).meeting, false);
  assert.equal(classifyPresence({ microphoneInUse: true, microphoneExact: false }, { ownMicrophone: false }).meeting, true);
  assert.equal(classifyPresence({ frontApp: 'us.zoom.xos' }).meeting, true);
  assert.equal(classifyPresence({ frontApp: 'Teams' }).meeting, true);
});

test('presence is focused only while typing in an editor or terminal', () => {
  assert.equal(classifyPresence({ frontApp: 'com.microsoft.VSCode' }, { idleSeconds: 2 }).focused, true);
  assert.equal(classifyPresence({ frontApp: 'WindowsTerminal' }, { idleSeconds: 2 }).focused, true);
  assert.equal(classifyPresence({ frontApp: 'com.apple.Safari' }, { idleSeconds: 2 }).focused, false);
  assert.equal(classifyPresence({ frontApp: 'com.microsoft.VSCode' }, { idleSeconds: 120 }).focused, false);
  assert.equal(classifyPresence({}, { idleSeconds: 2 }).focused, true);
});

test('each announcement rule can be switched off', async () => {
  let run = announcer(false, true, { quietInMeetings: false });
  run.instance.reply({ speech: '测试通过。' }, { provider: 'codex', scope: 'codex:a' });
  await run.flush();
  assert.equal(run.delivered[0].readAloud, true);

  run = announcer(true, false, { quietWhileFocused: false });
  run.instance.reply({ speech: '测试通过。' }, { provider: 'codex', scope: 'codex:a' });
  await run.flush();
  assert.equal(run.delivered[0].readAloud, true);

  run = announcer(false, false, { announceWaiting: false });
  run.instance.activity('waiting', { provider: 'claude', scope: 'claude:b', speakReplies: true });
  await run.flush();
  assert.deepEqual(run.delivered, []);

  run = announcer(false, false, { mergeAnnouncements: false });
  run.instance.reply({ speech: '测试通过。' }, { provider: 'codex', scope: 'codex:a' });
  run.instance.reply({ speech: '审查完成。' }, { provider: 'claude', scope: 'claude:b' });
  await run.flush();
  assert.deepEqual(run.delivered.map(item => item.speech), ['Codex：测试通过。', 'Claude：审查完成。']);
});

test('a session removed while an earlier check is pending stays removed', async () => {
  const delivered = [];
  const releases = [];
  const timers = [];
  const instance = createAnnouncer({
    presence: () => new Promise(resolve => releases.push(resolve)),
    label: () => 'Codex', format: { reply: (agent, summary) => summary, waiting: () => '' },
    deliver: item => delivered.push(item), timeout: callback => { timers.push(callback); return {}; }, cancel: () => {},
  });
  instance.reply({ speech: '一号。' }, { provider: 'codex', scope: 'codex:a' });
  timers.shift()();
  await new Promise(resolve => setImmediate(resolve));
  instance.remove(['codex:a']);
  instance.reply({ speech: '二号。' }, { provider: 'codex', scope: 'codex:b' });
  timers.shift()();
  await new Promise(resolve => setImmediate(resolve));
  releases[1]({});
  releases[0]({});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(delivered.map(item => item.speech), ['二号。']);
});

test('quiet meeting bubbles carry no gesture or expression', async () => {
  const { instance, delivered, flush } = announcer(false, true);
  instance.reply({ speech: '测试通过。', expression: 'smile' }, { provider: 'codex', scope: 'codex:a' });
  await flush();
  assert.equal(delivered[0].effect.action, undefined);
  assert.equal(delivered[0].effect.expression, undefined);
});

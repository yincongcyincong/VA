import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnnouncer, replySummary } from '../desktop/announcements.js';

function announcer(active = false) {
  const delivered = [];
  let flush;
  const state = { active };
  const instance = createAnnouncer({
    userActive: () => state.active,
    label: provider => ({ codex: 'Codex', claude: 'Claude' })[provider],
    format: { reply: (agent, summary) => `${agent}：${summary}`, waiting: agent => `${agent} 在等你确认。` },
    deliver: item => delivered.push(item),
    timeout: callback => { flush = callback; return {}; },
    cancel: () => { flush = undefined; },
  });
  return { instance, delivered, state, flush: () => flush?.() };
}

test('reply summary keeps only the first sentence without markdown', () => {
  assert.equal(replySummary('**测试全部通过**。改了 3 个文件，详情见会话。'), '测试全部通过。');
  assert.equal(replySummary('```js\nx()\n```\n结论：通过。'), '结论：通过。');
  assert.equal(replySummary('2 failing in payments. See chat for details.'), '2 failing in payments.');
});

test('an idle user hears one outcome line with the reply action', () => {
  const { instance, delivered, flush } = announcer(false);
  instance.reply({ speech: '测试通过。细节在会话里。', action: 'happy' }, { provider: 'codex', scope: 'codex:a' });
  flush();
  assert.deepEqual(delivered, [{ speech: 'Codex：测试通过。', readAloud: true,
    effect: { action: 'happy', expression: undefined, dance: undefined, scope: 'codex:a' } }]);
});

test('an active user gets a silent bubble and a nod', () => {
  const { instance, delivered, flush } = announcer(true);
  instance.reply({ speech: '测试通过。细节在会话里。' }, { provider: 'codex', scope: 'codex:a' });
  flush();
  assert.deepEqual(delivered, [{ speech: '测试通过。细节在会话里。', readAloud: false,
    effect: { action: 'nod', expression: undefined, scope: 'codex:a' } }]);
});

test('a blocked agent is announced once even while the user is active', () => {
  const { instance, delivered, flush } = announcer(true);
  const session = { provider: 'claude', scope: 'claude:b', speakReplies: true };
  instance.activity('waiting', session);
  instance.activity('waiting', session);
  flush();
  instance.activity('waiting', session);
  flush();
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].speech, 'Claude 在等你确认。');
  assert.equal(delivered[0].readAloud, true);
  instance.activity('thinking', session);
  instance.activity('waiting', session);
  flush();
  assert.equal(delivered.length, 2);
});

test('waiting is silent when the session does not read replies aloud', () => {
  const { instance, delivered, flush } = announcer(false);
  instance.activity('waiting', { provider: 'claude', scope: 'claude:b', speakReplies: false });
  flush();
  assert.deepEqual(delivered, []);
});

test('replies finishing close together merge into one line', () => {
  const { instance, delivered, flush } = announcer(false);
  instance.reply({ speech: '测试通过。' }, { provider: 'codex', scope: 'codex:a' });
  instance.reply({ speech: '审查完成。' }, { provider: 'claude', scope: 'claude:b' });
  flush();
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].speech, 'Codex：测试通过。 Claude：审查完成。');
  assert.equal(delivered[0].effect.scope, undefined);
});

test('removing a session drops its pending announcement', () => {
  const { instance, delivered, flush } = announcer(false);
  instance.reply({ speech: '测试通过。' }, { provider: 'codex', scope: 'codex:a' });
  instance.remove(['codex:a']);
  flush();
  assert.deepEqual(delivered, []);
});

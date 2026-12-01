import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInteractionStatus } from '../desktop/interaction-status.js';

test('interaction status keeps the latest stages and ignores work from an earlier target', () => {
  const published = [];
  let time = 100;
  const status = createInteractionStatus(value => published.push(value), () => ++time);
  const first = status.begin('local', 'microphone', 'recognized');
  status.record(first, 'waiting');
  status.record(first, 'waiting');
  status.record(first, 'failed', 'AGENT_TIMEOUT');
  assert.deepEqual(status.current().events.map(({ stage, code }) => [stage, code]), [
    ['recognized', undefined], ['waiting', undefined], ['failed', 'AGENT_TIMEOUT'],
  ]);
  const second = status.begin('astrbot', 'bot-chat', 'reply');
  status.record(first, 'speaking');
  assert.equal(status.current().id, second);
  assert.equal(status.current().stage, 'reply');
  status.reset();
  status.record(second, 'completed');
  assert.equal(status.current(), null);
  assert.equal(published.length, 5);
});

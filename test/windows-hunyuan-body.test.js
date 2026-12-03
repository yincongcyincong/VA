import assert from 'node:assert/strict';
import { test } from 'node:test';
import { windowsMotionParameters } from '../desktop/windows-motion-config.js';
import { windowsMotionForModel } from '../desktop/windows-motion.js';
import { windowsReferenceModels } from '../scripts/windows-reference-models.js';

test('Hunyuan bodies retain DeepSeek wrist stabilization when waving', () => {
  const parameters = windowsMotionParameters('wave');
  for (const name of ['Swimwear', 'Pearl-Lace']) {
    for (const suffix of ['', ' Draft']) {
      const result = windowsMotionForModel(parameters, `DeepSeek - ${name} Hunyuan V3${suffix}`);
      assert.equal(result.wristTwist, .8);
      assert.deepEqual(result.hands, parameters.hands);
      assert.deepEqual(result.posture, parameters.posture);
    }
  }
  assert.equal(windowsMotionForModel(parameters, 'Unrelated avatar'), parameters);
});

test('Windows ships both Hunyuan V3 outfits without retired V2 models', () => {
  assert.deepEqual(windowsReferenceModels.map(model => model.id), [
    '13_DeepSeek泳装混元_V3', '14_DeepSeek珍珠白蕾丝内衣混元_V3',
  ]);
  assert.ok(windowsReferenceModels.every(model => model.directory === 'deepseek-hunyuan-v3'));
});

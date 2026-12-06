import assert from 'node:assert/strict';
import { test } from 'node:test';
import { windowsMotionParameters } from '../desktop/windows-motion-config.js';
import { windowsMotionForModel } from '../desktop/windows-motion.js';
import catalog from '../config/model-catalog.json' with { type: 'json' };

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

test('the remote catalog includes both Hunyuan V3 outfits without retired V2 models', () => {
  const outfits = catalog.models.filter(model => model.file.startsWith('assets/optional-models/'));
  assert.deepEqual(outfits.map(model => model.id), [
    '13_DeepSeek泳装混元_V3', '14_DeepSeek珍珠白蕾丝内衣混元_V3',
  ]);
  assert.ok(outfits.every(model => /^assets\/optional-models\/deepseek-hunyuan-v3\/[^/]+\.vrm$/u.test(model.file)));
});

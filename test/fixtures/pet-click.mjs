import assert from 'node:assert/strict';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function checkPetClick(command, avatar, until) {
  const original = await command({ type: 'status' });
  const click = () => avatar.webContents.executeJavaScript(`(() => {
    const canvas = document.querySelector('#stage canvas');
    const rect = canvas.getBoundingClientRect();
    const point = { pointerId: 1, isPrimary: true, bubbles: true, button: 0,
      clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height * .45 };
    for (const type of ['pointerdown', 'pointerup']) {
      canvas.parentElement.dispatchEvent(new PointerEvent(type, point));
    }
  })()`);
  await command({ type: 'show' });
  await command({ type: 'click-through', enabled: true });
  await click();
  await delay(100);
  assert.notEqual((await command({ type: 'status' })).performance?.action, 'pet');
  await command({ type: 'click-through', enabled: false });
  async function check(model) {
    assert.ok(model.motions.includes('pet'));
    assert.ok((await command({ type: 'actions' })).actions.pet.supported);
    const before = (await command({ type: 'photo' })).png;
    await click();
    await until(async () => {
      const state = await command({ type: 'status' });
      return state.performance?.action === 'pet' && state.speech;
    }, 'pet motion and dialogue with integrations off: ' + model.name);
    await delay(550);
    assert.notEqual((await command({ type: 'photo' })).png, before, model.name + ' must move');
    await command({ type: 'stop' });
  }
  await check(original.model);
  if (process.env.VA_MODEL_ASSETS) {
    for (const file of ['sheriff-team/Doberman.vrm', 'linglingyang/Linglingyang.glb']) {
      const path = join(process.env.VA_MODEL_ASSETS, 'assets/models', file);
      const { model } = await command({ type: 'model', path });
      await check(model);
    }
    await command({ type: 'model', path: original.model.builtIn ? null : original.model.path });
  }
  if (original.clickThrough) await command({ type: 'click-through', enabled: true });
  if (!original.visible) await command({ type: 'hide' });
}

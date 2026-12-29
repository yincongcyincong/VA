import assert from 'node:assert/strict';

export async function checkGroupSettings(evaluate, waitFor, getDesktop) {
  const original = await getDesktop();
  assert.equal(original.groupMode, 'auto');
  const modes = ['auto', 'group', 'theater', 'off'];
  assert.deepEqual(await evaluate("Array.from(document.getElementById('group-mode').options, o => o.value)"), modes);
  for (const mode of [...modes.slice(1), original.groupMode]) {
    await evaluate(`{
      const select = document.getElementById('group-mode');
      select.value = '${mode}';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }`);
    await waitFor(async () => (await getDesktop()).groupMode === mode, 'group mode ' + mode);
  }
  await evaluate("document.getElementById('group-refresh').click()");
  await waitFor(() => evaluate("document.getElementById('group-members').textContent"), 'group status');
  assert.equal(await evaluate("document.getElementById('group-stop').hidden"), true);
  assert.equal(await evaluate("document.querySelector('#team-enabled, [name=multiple], #panel-avatar #profile-form')"), null);
  assert.equal(await evaluate("!!document.querySelector('#local-panel #profile-form')"), true);
  await waitFor(() => evaluate("document.querySelector('#profile-avatar option[value=va-cover]') !== null"), 'host model selector');
  for (const route of ['new', 'resume', 'shared']) {
    const state = await evaluate(`(() => {
      const field = document.getElementById('profile-route');
      field.value = '${route}';
      field.dispatchEvent(new Event('change'));
      return [document.getElementById('profile-agent').hidden, document.getElementById('profile-session').disabled];
    })()`);
    assert.deepEqual(state, [route === 'shared', route !== 'resume']);
  }
}

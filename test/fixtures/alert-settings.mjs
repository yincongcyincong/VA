import assert from 'node:assert/strict';

export async function checkAlertSettings(evaluate, waitFor, getDesktop) {
  const fields = ['showAgentActivity', 'announceWaiting', 'outcomeFirst', 'quietInMeetings', 'quietWhileFocused'];
  const original = await getDesktop();
  assert.equal(original.showAgentActivity, false);
  const previous = await evaluate("document.querySelector('#settings-tabs [aria-selected=true]').id");
  await evaluate("document.getElementById('tab-alerts').click()");
  await waitFor(() => evaluate("!document.getElementById('panel-alerts').hidden && !document.getElementById('show-activity').disabled"), 'agent alerts tab');
  const controls = await evaluate(`Array.from(document.querySelectorAll('#panel-alerts select'), s =>
    [s.dataset.setting, s.value, ...Array.from(s.options, option => option.textContent)])`);
  const labels = original.language === 'en' ? ['On', 'Off'] : ['开启', '关闭'];
  assert.deepEqual(controls, fields.map(field => [field, String(original[field]), ...labels]));
  for (const field of fields) {
    for (const value of [!original[field], original[field]]) {
      await evaluate(`{
        const select = document.querySelector('#panel-alerts [data-setting="${field}"]');
        select.value = '${value}';
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }`);
      await waitFor(async () => (await getDesktop())[field] === value, field + ' = ' + value);
    }
  }
  await evaluate(`document.getElementById('${previous}').click()`);
}

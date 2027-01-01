import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveLaunchDirectory } from '../lib/start.js';

for (const [platform, root, executable, expected, work] of [
  ['darwin', '/', '/Applications/VA.app/Contents/MacOS/VA', '/Applications', '/Users/test/Projects'],
  ['win32', 'C:\\', 'D:\\Apps\\VA\\VA.exe', 'D:\\Apps\\VA', 'C:\\Projects'],
]) {
  test(`${platform} profiles use the app directory when launched from a filesystem root`, () => {
    const options = { platform, executable, cwd: root };
    const parent = resolveLaunchDirectory({ ...options, inherited: '' });
    assert.equal(parent, expected);
    assert.equal(resolveLaunchDirectory({ ...options, inherited: root }), parent);
    assert.equal(resolveLaunchDirectory({ ...options, inherited: parent }), parent);
  });

  test(`${platform} profiles preserve a normal launch directory`, () => {
    const options = { platform, executable, cwd: work };
    assert.equal(resolveLaunchDirectory({ ...options, inherited: '' }), work);
    assert.equal(resolveLaunchDirectory({ ...options, inherited: root }), work);
    assert.equal(resolveLaunchDirectory({ ...options, cwd: root, inherited: work }), work);
  });
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupCommand } from './setup-integrations.mjs';

for (const [platform, flag] of [['win32', '-WithStepStone'], ['darwin', '--stepstone'], ['linux', '--stepstone']]) {
  test(platform + ': StepStone is opt-in and uses the same base setup', () => {
    const base = setupCommand(platform, []);
    assert.ok(!base.includes(flag));
    assert.deepEqual(setupCommand(platform, ['--stepstone']), [...base, flag]);
  });
}

test('Windows retains the explicit WSL distribution', () => {
  const args = ['-RuntimeTarget', 'wsl', '-Distribution', 'Ubuntu-24.04'];
  assert.deepEqual(setupCommand('win32', ['--stepstone', ...args]).slice(-5), ['-WithStepStone', ...args]);
});

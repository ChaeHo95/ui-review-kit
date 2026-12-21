import assert from 'node:assert/strict';
import test from 'node:test';
import { checkCli, checkFiles, checkReadme } from './verify-published.mjs';

test('requires the exact package version even when help succeeds', () => {
  for (const actual of ['0.3.0', '0.3.10', '0.3.1-beta.1']) {
    assert.throws(
      () =>
        checkCli('0.3.1', (flag) =>
          flag === '--version' ? `ui-review-kit v${actual} (schema 0.1)` : 'Usage: ui-review-kit',
        ),
      /Expected/,
    );
  }
});

test('checks help after a matching version and propagates command failures', () => {
  const flags = [];
  const invoke = (flag) => {
    flags.push(flag);
    if (flag === '--help') throw new Error('help failed');
    return 'ui-review-kit v0.3.1 (schema 0.1)\n';
  };
  assert.throws(() => checkCli('0.3.1', invoke), /help failed/);
  assert.deepEqual(flags, ['--version', '--help']);
});

test('requires the agent guide, helper, offline viewer and schema in the installed package', () => {
  for (const missing of [
    'dist/skills/ui-review-kit/SKILL.md',
    'dist/skills/ui-review-kit/scripts/design-evidence.mjs',
    'dist/viewer-template.html',
    'ui-review-kit.schema.json',
  ]) {
    assert.throws(() => checkFiles((file) => file !== missing), /Missing package file/);
  }
  assert.doesNotThrow(() => checkFiles(() => true));
});

test('verifies the published README after resolving the package image links', () => {
  const local = '![Report](docs/assets/overlay.png)';
  const published =
    '![Report](https://raw.githubusercontent.com/chaeho95/ui-review-kit/main/docs/assets/overlay.png)';
  assert.doesNotThrow(() => checkReadme(local, published));
  assert.throws(() => checkReadme(local, local), /README/);
  assert.throws(() => checkReadme(local, 'outdated'), /README/);
});

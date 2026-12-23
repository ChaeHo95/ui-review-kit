import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { waitForRegistry } from './wait-for-registry.mjs';
import { checkHelperTokens } from './verify-agent-review.mjs';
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

function registryFixture(headStatus = 200) {
  let elapsed = 0;
  const calls = [];
  return {
    calls,
    now: () => elapsed,
    pause: async (ms) => {
      elapsed += ms;
    },
    log: () => {},
    request: async (url, init) => {
      calls.push([url, init.method]);
      if (init.method === 'HEAD') return { status: headStatus };
      return {
        status: 200,
        json: async () => ({
          versions: elapsed >= 540000 ? { '0.7.1': { version: '0.7.1' } } : {},
        }),
      };
    },
  };
}

test('waits through a nine-minute publication delay and checks the exact tarball', async () => {
  const probe = registryFixture();
  await waitForRegistry('0.7.1', probe);
  assert.equal(probe.now(), 540000);
  assert.deepEqual(probe.calls.at(-1), [
    'https://registry.npmjs.org/ui-review-kit/-/ui-review-kit-0.7.1.tgz',
    'HEAD',
  ]);
});

test('bounds missing tarball retries and rejects permanent responses immediately', async () => {
  const delayed = registryFixture(404);
  await assert.rejects(waitForRegistry('0.7.1', delayed), /not available/);
  assert.equal(delayed.now(), 900000);
  const denied = registryFixture();
  let calls = 0;
  denied.request = async () => {
    calls++;
    return { status: 403 };
  };
  await assert.rejects(waitForRegistry('0.7.1', denied), /403/);
  assert.equal(calls, 1);
  await assert.rejects(waitForRegistry('latest', denied), /version/i);
  assert.equal(calls, 1);
});

test('retries only transient registry failures before a successful lookup', async () => {
  const probe = registryFixture();
  const responses = [404, 429, 503, 'timeout', 'network', 200];
  probe.request = async (_url, { method }) => {
    if (method === 'HEAD') return { status: 200 };
    const status = responses.shift();
    if (status === 'timeout') throw new DOMException('deadline', 'TimeoutError');
    if (status === 'network') throw new TypeError('fetch failed');
    return { status, json: async () => ({ versions: { '0.7.1': { version: '0.7.1' } } }) };
  };
  await waitForRegistry('0.7.1', probe);
  assert.equal(probe.now(), 150000);
});

test('checks the token list of the source helper in this checkout', () => {
  checkHelperTokens(fileURLToPath(new URL('design-evidence.mjs', import.meta.url)), tmpdir());
});

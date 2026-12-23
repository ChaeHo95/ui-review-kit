import assert from 'node:assert/strict';
import test from 'node:test';
import { VIEWER_BUDGET_BYTES, checkViewerBudget, parseLimit } from './check-viewer-budget.mjs';

test('keeps the limit at 300 KiB', () => {
  assert.equal(VIEWER_BUDGET_BYTES, 300 * 1024);
  assert.equal(parseLimit(undefined), VIEWER_BUDGET_BYTES);
  assert.equal(parseLimit(''), VIEWER_BUDGET_BYTES);
  assert.equal(parseLimit('1000'), 1000);
  for (const value of ['0', '-1', '1.5', 'abc']) assert.throws(() => parseLimit(value), /budget/);
});

test('passes at the limit and fails one byte over it', () => {
  const atLimit = checkViewerBudget('a'.repeat(100), 100);
  assert.equal(atLimit.ok, true);
  assert.match(atLimit.message, /100 bytes .*0 bytes under the limit of 100 bytes/);
  const over = checkViewerBudget('a'.repeat(101), 100);
  assert.equal(over.ok, false);
  assert.match(over.message, /101 bytes .*1 bytes over the limit of 100 bytes/);
});

test('counts bytes, so multibyte text weighs more than its length', () => {
  assert.equal(checkViewerBudget('\u00e9'.repeat(60), 100).ok, false);
});

test('rejects a bundle that carries the development sample report', () => {
  const result = checkViewerBudget('<script>"data:image/svg+xml;utf8,"</script>');
  assert.equal(result.ok, false);
  assert.match(result.message, /sample report/);
});

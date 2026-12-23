import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { assertStorageState, runInspect, runReview, StorageStateError } from './index.js';

const dir = mkdtempSync(path.join(tmpdir(), 'urk-state-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it('stops before the browser starts when the storage state is not a saved state', async () => {
  const listProblem = 'is not a saved browser state with "cookies" and "origins" lists';
  const cases: [string, string, string][] = [
    ['empty.json', '', 'is empty'],
    ['cut.json', '{"cookies":[{"name":"sid","value":"private-fixture"', 'is not valid JSON'],
    ['list.json', '[]', listProblem],
    ['shape.json', '{"cookies":"private-fixture"}', listProblem],
  ];
  for (const [name, content, problem] of cases) {
    const storageState = path.join(dir, name);
    writeFileSync(storageState, content);
    for (const run of [
      () => runInspect({ url: 'http://127.0.0.1:9', storageState }),
      () =>
        runReview({ baseUrl: 'http://127.0.0.1:9', headUrl: 'http://127.0.0.1:9', storageState }),
    ]) {
      const error = await run().then(
        () => undefined,
        (reason: unknown) => reason,
      );
      expect(error).toBeInstanceOf(StorageStateError);
      expect((error as Error).message).toContain(storageState);
      expect((error as StorageStateError).problem).toBe(problem);
      expect((error as Error).message).not.toContain('private-fixture');
    }
  }
});

it('names a missing file as unreadable and keeps the message format', () => {
  const missing = path.join(dir, 'missing.json');
  let error: unknown;
  try {
    assertStorageState(missing);
  } catch (reason) {
    error = reason;
  }
  expect((error as StorageStateError).problem).toBe('could not be read');
  expect((error as Error).message).toBe(
    `Storage state file "${missing}" could not be read. Save the signed-in state again with Playwright's storageState() and pass that file.`,
  );
  expect(() => assertStorageState(undefined)).not.toThrow();
});

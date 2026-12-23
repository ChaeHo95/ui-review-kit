import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { runInspect, runReview, StorageStateError } from './index.js';

const dir = mkdtempSync(path.join(tmpdir(), 'urk-state-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it('stops before the browser starts when the storage state is not a saved state', async () => {
  const cases: [string, string][] = [
    ['empty.json', ''],
    ['cut.json', '{"cookies":[{"name":"sid","value":"private-fixture"'],
    ['list.json', '[]'],
    ['shape.json', '{"cookies":"private-fixture"}'],
  ];
  for (const [name, content] of cases) {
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
      expect((error as Error).message).not.toContain('private-fixture');
    }
  }
});

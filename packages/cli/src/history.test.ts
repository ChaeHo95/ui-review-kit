import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect } from 'vitest';
import { runCli } from './index.js';

it('distinguishes added and removed checks from visual transitions without echoing content', async () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'urk-history-'));
  try {
    const save = (file: string, flags: Record<string, boolean>, width = 400) => {
      const results = Object.entries(flags).map(([route, changed]) => ({
        route,
        viewport: 'phone',
        screenshots: { changed, headDataUrl: 'private-image' },
      }));
      writeFileSync(
        path.join(cwd, file),
        JSON.stringify({
          schemaVersion: '0.1',
          createdAt: new Date().toISOString(),
          summary: {
            totalChecks: results.length,
            status: 'warn',
            visualChanges: results.filter((r) => r.screenshots.changed).length,
            newConsoleErrors: 0,
            newLayoutIssues: 0,
            networkRegressions: 0,
          },
          viewports: [{ name: 'phone', width, height: 800 }],
          results,
        }),
      );
    };
    save('one', { '/a': true, '/b': false, '/removed': true });
    save('two', { '/b': true, '/a': false, '/added': false });
    save('three', { '/a': false }, 390);
    const out: string[] = [];
    const io = {
      stdout: (s: string) => out.push(s),
      stderr: (s: string) => out.push(s),
      env: { cwd },
    };
    expect(await runCli(['history', 'one', 'two', 'three'], io)).toBe(0);
    expect(out).toHaveLength(1);
    expect(out[0]).not.toContain('private-image');
    const result = JSON.parse(out[0]);
    expect(result.history[0].delta).toBeNull();
    expect(result.history[1].delta).toMatchObject({
      newVisualChanges: 1,
      clearedVisualChanges: 1,
      added: 1,
      removed: 1,
      visualChanges: -1,
    });
    expect(result.history[2].delta).toMatchObject({
      added: 1,
      removed: 3,
      clearedVisualChanges: 0,
    });
    writeFileSync(path.join(cwd, 'broken'), '{"schemaVersion":"unsupported"}');
    for (const files of [['one'], ['one', 'broken'], ['missing', 'two']])
      expect(await runCli(['history', ...files], io)).toBe(2);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

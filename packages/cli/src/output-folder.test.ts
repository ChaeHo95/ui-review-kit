import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { runInspect, runReview } from '@ui-review-kit/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './index.js';
import { assertOutputFile, assertOutputFolder, lockFolder } from './output-folder.js';

let cwd: string;
beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), 'urk-output-'));
  writeFileSync(path.join(cwd, 'taken'), 'x');
});
afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

const at = (...parts: string[]) => path.join(cwd, ...parts);

async function run(argv: string[]) {
  const review = vi.fn<typeof runReview>();
  const inspect = vi.fn<typeof runInspect>();
  const lines: string[] = [];
  const print = (line: string) => lines.push(line);
  const code = await runCli(argv, {
    stdout: print,
    stderr: print,
    env: { cwd },
    runReviewFn: review,
    runInspectFn: inspect,
  });
  return {
    code,
    text: lines.join('\n'),
    started: review.mock.calls.length + inspect.mock.calls.length,
  };
}

describe('output folder', () => {
  it('accepts a folder that does not exist yet and creates nothing', () => {
    expect(() => assertOutputFolder(at('new', 'deep'))).not.toThrow();
    expect(() => assertOutputFile(at('new', 'summary.md'))).not.toThrow();
    expect(readdirSync(cwd)).toEqual(['taken']);
  });

  it('refuses a path that cannot hold the results', () => {
    expect(() => assertOutputFolder(at('taken'))).toThrow(/"[^"]*taken" is a file/);
    expect(() => assertOutputFolder(at('taken', 'deep'))).toThrow(/"[^"]*taken" is a file/);
    expect(() => assertOutputFile(at('taken', 'summary.md'))).toThrow(/"[^"]*taken" is a file/);
    expect(() => assertOutputFile(cwd)).toThrow(/is a directory/);
  });

  // The root user can write everywhere, and Windows has no such permission.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'refuses a folder without write access',
    () => {
      mkdirSync(at('locked'));
      chmodSync(at('locked'), 0o500);
      try {
        expect(() => assertOutputFolder(at('locked', 'new'))).toThrow(/write access/);
      } finally {
        chmodSync(at('locked'), 0o700);
      }
    },
  );

  it('stops before the first page is captured', async () => {
    const compare = ['--base', 'http://127.0.0.1:1', '--head', 'http://127.0.0.1:2', '--no-open'];
    writeFileSync(
      at('plan.json'),
      JSON.stringify({
        base: 'http://127.0.0.1:1',
        head: 'http://127.0.0.1:2',
        roles: [
          { name: 'guest', steps: [{ action: 'visible', selector: 'main' }] },
          { name: 'member', steps: [{ action: 'visible', selector: 'main' }] },
        ],
      }),
    );
    mkdirSync(at('runs'));
    writeFileSync(at('runs', 'member'), 'x');
    for (const argv of [
      [...compare, '--out', 'taken'],
      [...compare, '--out', 'fresh', '--markdown-out', 'taken/summary.md'],
      [...compare, '--out', 'taken', '--json'],
      ['inspect', 'http://127.0.0.1:1', '--out', 'taken'],
      ['scenario', 'plan.json', '--out', 'taken'],
      // The second role would fail after the first one ran.
      ['scenario', 'plan.json', '--out', 'runs'],
    ]) {
      const { code, text, started } = await run(argv);
      expect({ code, started }, argv.join(' ')).toEqual({ code: 2, started: 0 });
      expect(text, argv.join(' ')).toMatch(/ is a file/);
    }
    expect(existsSync(at('fresh'))).toBe(false);
  });
});

describe('folder lock', () => {
  it('waits until the other run has replaced its files', async () => {
    const first = lockFolder(cwd);
    const [lock] = readdirSync(cwd).filter((name) => name !== 'taken');
    const script = 'setTimeout(() => require("fs").rmdirSync(process.argv[1]), 200)';
    const other = spawn(process.execPath, ['-e', script, at(lock ?? '')]);
    const started = performance.now();
    const release = lockFolder(cwd);
    expect(performance.now() - started).toBeGreaterThan(150);
    release();
    first();
    expect(readdirSync(cwd)).toEqual(['taken']);
    if (other.exitCode === null) await once(other, 'exit');
  });

  it('takes over from a run that was stopped', () => {
    lockFolder(cwd);
    lockFolder(cwd, 40)();
    expect(readdirSync(cwd)).toEqual(['taken']);
  });

  it('reports a folder that cannot be locked', () => {
    expect(() => lockFolder(at('missing'))).toThrow(/ENOENT/);
  });
});

describe('command line entry', () => {
  it('prints the help of every command', async () => {
    for (const command of ['scenario', 'history', 'mcp-http', 'audit', 'doctor', 'init', 'inspect'])
      for (const flag of ['--help', '-h']) {
        const { code, text } = await run([command, flag]);
        expect({ code, help: text.startsWith('Usage: ui-review-kit') }, command).toEqual({
          code: 0,
          help: true,
        });
      }
  });

  it('ends a crash with exit code 2, because 1 means a failed policy', async () => {
    for (const [argv, expected] of [
      [['--version'], 'Error: boom'],
      [['--version', '--json'], /"ok":false,"exitCode":2.*boom/],
      [['history', 'a.json', 'b.json'], '{"exitCode":2,"error":"boom"}'],
      [['init', '--json'], '{"exitCode":2,"error":"boom"}'],
    ] as const) {
      const lines: string[] = [];
      let calls = 0;
      const print = (line: string) => {
        calls += 1;
        if (calls === 1) throw new Error('boom');
        lines.push(line);
      };
      expect(await runCli([...argv], { stdout: print, stderr: print, env: { cwd } })).toBe(2);
      if (typeof expected === 'string') expect(lines).toEqual([expected]);
      else expect(lines.join()).toMatch(expected);
    }
  });
});

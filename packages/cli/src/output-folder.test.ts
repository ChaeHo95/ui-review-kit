import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { runInspect, runReview } from '@ui-review-kit/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './index.js';
import {
  assertOutputFile,
  assertOutputFolder,
  assertOutputs,
  lockFolder,
} from './output-folder.js';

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

  it('refuses a folder in which a result cannot get its place', () => {
    mkdirSync(at('out', 'report.html'), { recursive: true });
    expect(() => assertOutputs(at('out'), [])).not.toThrow();
    expect(() => assertOutputs(at('out'), ['report.json', 'report.html'])).toThrow(
      /"[^"]*report\.html" is a directory or a link/,
    );
    writeFileSync(at('out', 'images'), 'x');
    expect(() => assertOutputs(at('out'), [])).toThrow(/"[^"]*images" is a file/);
    expect(() => assertOutputs(at('new'), ['report.json'])).not.toThrow();
  });

  it.skipIf(process.platform === 'win32')('refuses links that lead nowhere or to a file', () => {
    symlinkSync(at('gone'), at('link'));
    for (const folder of [at('link'), at('link', 'deep')])
      expect(() => assertOutputFolder(folder)).toThrow(
        /"[^"]*link" is a link to a folder that does not exist/,
      );
    mkdirSync(at('out'));
    symlinkSync(at('taken'), at('out', 'report.json'));
    expect(() => assertOutputs(at('out'), ['report.json'])).toThrow(/is a directory or a link/);
  });

  // The root user can write everywhere, and Windows has no such permission.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'refuses a folder without write access',
    () => {
      mkdirSync(at('locked'));
      chmodSync(at('locked'), 0o500);
      try {
        expect(() => assertOutputFolder(at('locked', 'new'))).toThrow(/write access/);
        expect(() => assertOutputFile(at('locked', 'summary.md'))).toThrow(/write access/);
      } finally {
        chmodSync(at('locked'), 0o700);
      }
    },
  );

  // A file such as /dev/stdout takes text although nobody can add a file next to it.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'asks an existing file and not its folder for write access',
    () => {
      mkdirSync(at('locked'));
      writeFileSync(at('locked', 'open.md'), 'x');
      writeFileSync(at('locked', 'closed.md'), 'x', { mode: 0o400 });
      chmodSync(at('locked'), 0o500);
      try {
        expect(() => assertOutputFile(at('locked', 'open.md'))).not.toThrow();
        expect(() => assertOutputFile(at('locked', 'closed.md'))).toThrow(
          /no write access to "[^"]*closed\.md"/,
        );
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
    mkdirSync(at('used', 'member'), { recursive: true });
    writeFileSync(at('used', 'images'), 'x');
    writeFileSync(at('used', 'member', 'images'), 'x');
    for (const argv of [
      [...compare, '--out', 'taken'],
      [...compare, '--out', 'fresh', '--markdown-out', 'taken/summary.md'],
      [...compare, '--out', 'taken', '--json'],
      ['inspect', 'http://127.0.0.1:1', '--out', 'taken'],
      ['scenario', 'plan.json', '--out', 'taken'],
      // The second role would fail after the first one ran.
      ['scenario', 'plan.json', '--out', 'runs'],
      // The folder itself is fine, but a file has the name of its image folder.
      [...compare, '--out', 'used'],
      ['inspect', 'http://127.0.0.1:1', '--out', 'used'],
      ['audit', 'http://127.0.0.1:1', '--out', 'used'],
      ['scenario', 'plan.json', '--out', 'used'],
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

  it('keeps waiting while other runs hold the lock one after the other', async () => {
    lockFolder(cwd);
    // A new time stands for the lock of the next run.
    const script = `const fs = require('fs'); let runs = 0; console.log('ready');
      const next = setInterval(() => {
        if (++runs < 9) return fs.utimesSync(process.argv[1], new Date(), new Date());
        clearInterval(next); fs.rmdirSync(process.argv[1]);
      }, 100);`;
    const others = spawn(process.execPath, ['-e', script, at('.review-lock')]);
    await once(others.stdout, 'data');
    const started = performance.now();
    lockFolder(cwd, 500)();
    expect(performance.now() - started).toBeGreaterThan(700);
    if (others.exitCode === null) await once(others, 'exit');
    expect(others.exitCode).toBe(0);
  });

  it('takes over from a run that was stopped', () => {
    lockFolder(cwd);
    lockFolder(cwd, 40)();
    expect(readdirSync(cwd)).toEqual(['taken']);
  });

  it('takes over at once when the lock is old', () => {
    lockFolder(cwd);
    const before = new Date(Date.now() - 6000);
    utimesSync(at('.review-lock'), before, before);
    const started = performance.now();
    lockFolder(cwd)();
    expect(performance.now() - started).toBeLessThan(1000);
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

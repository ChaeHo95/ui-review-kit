import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ReviewSummary } from '@ui-review-kit/core';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG_FILENAME } from './config.js';
import { CLI_VERSION, determineExitCode, formatVersion, runCli } from './index.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'urk-cli-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeSummary(overrides: Partial<ReviewSummary> = {}): ReviewSummary {
  return {
    totalChecks: 2,
    visualChanges: 0,
    newConsoleErrors: 0,
    newLayoutIssues: 0,
    networkRegressions: 0,
    status: 'pass',
    ...overrides,
  };
}

describe('ui-review-kit CLI', () => {
  it('formats the CLI version string with schema version', () => {
    expect(CLI_VERSION).toBe('0.1.0');
    expect(formatVersion()).toBe('ui-review-kit v0.1.0 (schema 0.1)');
  });

  it('computes exit codes for none, regressions, and visual modes', () => {
    const passSummary = makeSummary({ status: 'pass', visualChanges: 0 });
    const visualWarnSummary = makeSummary({ status: 'warn', visualChanges: 1 });
    const failSummary = makeSummary({ status: 'fail', newLayoutIssues: 1 });

    expect(determineExitCode(failSummary, 'none')).toBe(0);
    expect(determineExitCode(passSummary, 'regressions')).toBe(0);
    expect(determineExitCode(visualWarnSummary, 'regressions')).toBe(0);
    expect(determineExitCode(failSummary, 'regressions')).toBe(1);
    expect(determineExitCode(passSummary, 'visual')).toBe(0);
    expect(determineExitCode(visualWarnSummary, 'visual')).toBe(1);
    expect(determineExitCode(failSummary, 'visual')).toBe(1);
  });

  it('returns exit code 0 for --help and --version, and 2 for invalid arguments', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const io = {
      stdout: (msg: string) => out.push(msg),
      stderr: (msg: string) => err.push(msg),
    };

    expect(await runCli(['--help'], io)).toBe(0);
    const helpOutput = out.join('\n');
    expect(helpOutput).toContain('Usage: ui-review-kit');
    expect(helpOutput).toContain('--config, -c <path>');
    expect(helpOutput).toContain('--no-config');
    expect(helpOutput).toContain('ui-review-kit.config.json');

    expect(await runCli(['--version'], io)).toBe(0);
    expect(out.join('\n')).toContain('ui-review-kit v0.1.0');

    expect(await runCli(['--base', 'ftp://invalid'], io)).toBe(2);
    expect(err.join('\n')).toContain('Error:');
  });

  it('allows --help and --version to succeed even when ui-review-kit.config.json is broken', async () => {
    const dir = createTempDir();
    writeFileSync(path.join(dir, DEFAULT_CONFIG_FILENAME), '{ broken json', 'utf8');

    const out: string[] = [];
    const err: string[] = [];
    const io = {
      stdout: (msg: string) => out.push(msg),
      stderr: (msg: string) => err.push(msg),
      env: { cwd: dir },
    };

    expect(await runCli(['--help'], io)).toBe(0);
    expect(await runCli(['--version'], io)).toBe(0);
    expect(err).toEqual([]);
  });

  it('returns exit code 2 with specific errors for missing or invalid config files', async () => {
    const dir = createTempDir();
    const runWithDir = async (argv: string[]) => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await runCli(argv, {
        stdout: (msg) => out.push(msg),
        stderr: (msg) => err.push(msg),
        env: { cwd: dir },
      });
      return { code, out: out.join('\n'), err: err.join('\n') };
    };

    const missing = await runWithDir(['--config', 'does-not-exist.json']);
    expect(missing.code).toBe(2);
    expect(missing.err).toContain('Config file not found');

    const conflict = await runWithDir(['--config', 'a.json', '--no-config']);
    expect(conflict.code).toBe(2);
    expect(conflict.err).toContain('cannot be used together');

    writeFileSync(path.join(dir, DEFAULT_CONFIG_FILENAME), '{ broken json', 'utf8');
    const brokenJson = await runWithDir([]);
    expect(brokenJson.code).toBe(2);
    expect(brokenJson.err).toContain('Invalid JSON');

    writeFileSync(
      path.join(dir, DEFAULT_CONFIG_FILENAME),
      JSON.stringify({ base: 'http://127.0.0.1:4173', unknownOption: true }),
      'utf8',
    );
    const unknownKey = await runWithDir([]);
    expect(unknownKey.code).toBe(2);
    expect(unknownKey.err).toContain('unknown option(s): unknownOption');

    writeFileSync(
      path.join(dir, DEFAULT_CONFIG_FILENAME),
      JSON.stringify({ base: 'http://127.0.0.1:4173', timeout: 'fast' }),
      'utf8',
    );
    const wrongType = await runWithDir([]);
    expect(wrongType.code).toBe(2);
    expect(wrongType.err).toContain('"timeout" must be a positive integer');
  });
});

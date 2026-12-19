import type { ReviewSummary } from '@ui-review-kit/core';
import { describe, expect, it } from 'vitest';
import { CLI_VERSION, determineExitCode, formatVersion, runCli } from './index.js';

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
    expect(out.join('\n')).toContain('Usage: ui-review-kit');

    expect(await runCli(['--version'], io)).toBe(0);
    expect(out.join('\n')).toContain('ui-review-kit v0.1.0');

    expect(await runCli(['--base', 'ftp://invalid'], io)).toBe(2);
    expect(err.join('\n')).toContain('Error:');
  });
});

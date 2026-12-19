import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ReviewReport, ReviewSummary } from '@ui-review-kit/core';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG_FILENAME } from './config.js';
import { CLI_VERSION, determineExitCode, formatVersion, runCli } from './index.js';
import type { AgentJsonError, AgentJsonSummary } from './json-output.js';
import { buildCheckImageSlug } from './write-images.js';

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
    expect(CLI_VERSION).toBe('0.2.0');
    expect(formatVersion()).toBe('ui-review-kit v0.2.0 (schema 0.1)');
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
    expect(helpOutput).toContain('--markdown-out <path>');
    expect(helpOutput).toContain('--config, -c <path>');
    expect(helpOutput).toContain('--no-config');
    expect(helpOutput).toContain('ui-review-kit.config.json');

    expect(await runCli(['--version'], io)).toBe(0);
    expect(out.join('\n')).toContain('ui-review-kit v0.2.0');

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

  it('writes disk PNG files and emits base64-free --json evidence for pass and fail runs', async () => {
    const dir = createTempDir();
    const templatePath = path.join(dir, 'template.html');
    writeFileSync(
      templatePath,
      '<!doctype html><html><body><div id="root"></div><!--__UI_REVIEW_KIT_REPORT__--></body></html>',
      'utf8',
    );

    // Minimal valid 1x1 transparent PNG
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const tinyDataUrl = `data:image/png;base64,${tinyPngBase64}`;

    const makeMockReport = (status: 'pass' | 'fail'): ReviewReport => ({
      schemaVersion: '0.1',
      createdAt: '2026-12-19T00:00:00.000Z',
      baseUrl: 'http://127.0.0.1:4173/',
      headUrl: 'http://127.0.0.1:4174/',
      routes: ['/', '/pricing'],
      viewports: [{ name: 'mobile', width: 375, height: 812 }],
      summary: makeSummary(
        status === 'fail'
          ? {
              totalChecks: 2,
              visualChanges: 1,
              newConsoleErrors: 1,
              newLayoutIssues: 2,
              networkRegressions: 1,
              status: 'fail',
            }
          : { totalChecks: 2, status: 'pass' },
      ),
      results: [
        {
          route: '/',
          viewport: 'mobile',
          baseUrl: 'http://127.0.0.1:4173/',
          headUrl: 'http://127.0.0.1:4174/',
          screenshots: {
            baseDataUrl: tinyDataUrl,
            headDataUrl: tinyDataUrl,
            diffDataUrl: tinyDataUrl,
            width: 375,
            height: 812,
            diffPixels: 0,
            diffRatio: 0,
            baseWidth: 375,
            baseHeight: 812,
            headWidth: 375,
            headHeight: 812,
            overlapDiffPixels: 0,
            overlapDiffRatio: 0,
            paddingDiffPixels: 0,
          },
          newLayoutIssues: [],
          existingLayoutIssues: [],
          newConsoleIssues: [],
          existingConsoleIssues: [],
          networkDiff: {
            added: [],
            removed: [],
            statusChanged: [],
            responseKeysChanged: [],
          },
        },
        {
          route: '/pricing',
          viewport: 'mobile',
          baseUrl: 'http://127.0.0.1:4173/pricing',
          headUrl: 'http://127.0.0.1:4174/pricing',
          screenshots: {
            baseDataUrl: tinyDataUrl,
            headDataUrl: tinyDataUrl,
            diffDataUrl: tinyDataUrl,
            width: 532,
            height: 900,
            diffPixels: status === 'fail' ? 1200 : 0,
            diffRatio: status === 'fail' ? 0.025 : 0,
            baseWidth: 375,
            baseHeight: 850,
            headWidth: 532,
            headHeight: 900,
            overlapDiffPixels: status === 'fail' ? 800 : 0,
            overlapDiffRatio: status === 'fail' ? 0.02 : 0,
            paddingDiffPixels: status === 'fail' ? 400 : 0,
          },
          newLayoutIssues:
            status === 'fail'
              ? [
                  {
                    type: 'horizontal-overflow',
                    selector: 'div.promo-banner',
                    detail:
                      'Element right edge (532px) exceeds viewport width (375px; scrollWidth=532px)',
                  },
                  {
                    type: 'broken-image',
                    selector: 'img.plan-badge',
                    detail: 'Broken image: /missing-badge.png',
                  },
                ]
              : [],
          existingLayoutIssues: [],
          newConsoleIssues:
            status === 'fail'
              ? [
                  {
                    level: 'error',
                    source: 'console',
                    message: 'TypeError: Cannot read properties of undefined',
                    fingerprint: 'console:TypeError: Cannot read properties of undefined',
                  },
                  {
                    level: 'warning',
                    source: 'console',
                    message: 'Deprecated API warning',
                    fingerprint: 'console:Deprecated API warning',
                  },
                ]
              : [],
          existingConsoleIssues: [],
          networkDiff:
            status === 'fail'
              ? {
                  added: [{ method: 'GET', path: '/api/telemetry', status: 200 }],
                  removed: [{ method: 'GET', path: '/api/legacy', status: 200 }],
                  statusChanged: [
                    {
                      method: 'GET',
                      path: '/api/plans',
                      baseStatus: 200,
                      headStatus: 500,
                      isRegression: true,
                    },
                  ],
                  responseKeysChanged: [
                    {
                      method: 'GET',
                      path: '/api/plans',
                      addedKeys: ['error'],
                      removedKeys: ['plans'],
                    },
                  ],
                }
              : { added: [], removed: [], statusChanged: [], responseKeysChanged: [] },
        },
      ],
    });

    const failOut: string[] = [];
    const failErr: string[] = [];
    const failDir = path.join(dir, 'fail-out');
    const markdownRelPath = path.join('nested', 'pr-summary.md');
    const failCode = await runCli(
      [
        '--base',
        'http://127.0.0.1:4173',
        '--head',
        'http://127.0.0.1:4174',
        '--routes',
        '/,/pricing',
        '--viewports',
        'mobile',
        '--out',
        failDir,
        '--markdown-out',
        markdownRelPath,
        '--no-open',
        '--json',
      ],
      {
        stdout: (msg) => failOut.push(msg),
        stderr: (msg) => failErr.push(msg),
        env: { cwd: dir },
        templatePath,
        runReviewFn: async () => makeMockReport('fail'),
      },
    );

    expect(failCode).toBe(1);
    expect(failErr).toEqual([]);
    const rawFailJson = failOut.join('\n');
    expect(rawFailJson).not.toContain('data:image/png;base64');

    const failPayload = JSON.parse(rawFailJson) as AgentJsonSummary;
    expect(failPayload.ok).toBe(false);
    expect(failPayload.exitCode).toBe(1);
    expect(failPayload.markdownSummaryPath).toBe(path.resolve(dir, markdownRelPath));
    expect(existsSync(failPayload.markdownSummaryPath ?? '')).toBe(true);
    const writtenMarkdown = readFileSync(failPayload.markdownSummaryPath ?? '', 'utf8');
    expect(writtenMarkdown.startsWith('<!-- ui-review-kit-comment -->\n')).toBe(true);
    expect(writtenMarkdown).toContain('Status: FAIL (2 checks)');
    expect(writtenMarkdown).toContain('| `/pricing` | `mobile` | 2.50% | 2 | 1 | 1 | fail |');
    expect(failPayload.results).toHaveLength(2);
    expect(failPayload.checks).toHaveLength(2);

    const pricingCheck = failPayload.checks[1];
    expect(pricingCheck).toBeDefined();
    expect(pricingCheck?.status).toBe('fail');
    expect(pricingCheck?.visual.changed).toBe(true);
    expect(pricingCheck?.visual.baseDimensions).toEqual({ width: 375, height: 850 });
    expect(pricingCheck?.visual.headDimensions).toEqual({ width: 532, height: 900 });
    expect(pricingCheck?.visual.overlapDiffPixels).toBe(800);
    expect(pricingCheck?.visual.paddingDiffPixels).toBe(400);
    expect(pricingCheck?.layout.horizontalOverflow).toEqual({
      scrollWidth: 532,
      innerWidth: 375,
      offendingSelectors: ['div.promo-banner'],
    });
    expect(pricingCheck?.layout.brokenImages).toEqual(['/missing-badge.png']);
    expect(pricingCheck?.console).toEqual([
      {
        source: 'console',
        level: 'error',
        message: 'TypeError: Cannot read properties of undefined',
      },
    ]);
    expect(pricingCheck?.network.regressions).toEqual([
      { method: 'GET', pathname: '/api/plans', baseStatus: 200, headStatus: 500 },
    ]);
    expect(pricingCheck?.network.added).toEqual([
      { method: 'GET', pathname: '/api/telemetry', status: 200 },
    ]);
    expect(pricingCheck?.network.removed).toEqual([
      { method: 'GET', pathname: '/api/legacy', status: 200 },
    ]);
    expect(pricingCheck?.network.responseKeysChanged).toEqual([
      { method: 'GET', pathname: '/api/plans', addedKeys: ['error'], removedKeys: ['plans'] },
    ]);

    for (const check of failPayload.checks) {
      for (const imgPath of [
        check.visual.images.base,
        check.visual.images.head,
        check.visual.images.diff,
      ]) {
        expect(path.dirname(imgPath)).toBe(path.join(failDir, 'images'));
        expect(existsSync(imgPath)).toBe(true);
        const bytes = readFileSync(imgPath);
        expect(bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);
      }
    }

    const html = readFileSync(failPayload.reportHtmlPath, 'utf8');
    expect(html).toContain('window.__UI_REVIEW_KIT_REPORT__=');
    expect(html).toContain(tinyPngBase64);

    const passOut: string[] = [];
    const passDir = path.join(dir, 'pass-out');
    const passCode = await runCli(
      [
        '--base',
        'http://127.0.0.1:4173',
        '--head',
        'http://127.0.0.1:4174',
        '--out',
        passDir,
        '--no-open',
        '--json',
      ],
      {
        stdout: (msg) => passOut.push(msg),
        stderr: () => undefined,
        env: { cwd: dir },
        templatePath,
        runReviewFn: async () => makeMockReport('pass'),
      },
    );
    expect(passCode).toBe(0);
    const passPayload = JSON.parse(passOut.join('\n')) as AgentJsonSummary;
    expect(passPayload.ok).toBe(true);
    expect(passPayload.exitCode).toBe(0);
    expect(passPayload.checks.every((check) => check.status === 'pass')).toBe(true);

    // Ensure colliding route slugs get unique filenames
    const slugs = new Set<string>();
    const slugA = buildCheckImageSlug('/a-b', 'desktop', slugs);
    const slugB = buildCheckImageSlug('/a/b', 'desktop', slugs);
    expect(slugA).not.toBe(slugB);
  });

  it('emits structured JSON error objects on exit code 2 when --json is enabled', async () => {
    const dir = createTempDir();
    const templatePath = path.join(dir, 'template.html');
    writeFileSync(templatePath, '<!--__UI_REVIEW_KIT_REPORT__-->', 'utf8');

    const runJsonError = async (
      argv: string[],
      runReviewFn?: () => Promise<ReviewReport>,
    ): Promise<{ code: number; payload: AgentJsonError; stderr: string }> => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await runCli(argv, {
        stdout: (msg) => out.push(msg),
        stderr: (msg) => err.push(msg),
        env: { cwd: dir },
        templatePath,
        ...(runReviewFn ? { runReviewFn } : {}),
      });
      return {
        code,
        payload: JSON.parse(out.join('\n')) as AgentJsonError,
        stderr: err.join('\n'),
      };
    };

    const invalidArgs = await runJsonError(['--base', 'ftp://invalid', '--json']);
    expect(invalidArgs.code).toBe(2);
    expect(invalidArgs.stderr).toBe('');
    expect(invalidArgs.payload).toMatchObject({
      ok: false,
      exitCode: 2,
      error: { code: 'INVALID_ARGS' },
    });
    expect(invalidArgs.payload.error.hint).toContain('--help');

    const missingConfig = await runJsonError(['--config', 'missing.json', '--json']);
    expect(missingConfig.code).toBe(2);
    expect(missingConfig.payload.error.code).toBe('CONFIG_ERROR');
    expect(missingConfig.payload.error.hint).toContain('--no-config');

    const browserMissing = await runJsonError(
      ['--base', 'http://127.0.0.1:4173', '--head', 'http://127.0.0.1:4174', '--json'],
      async () => {
        throw new Error(
          "Playwright Chromium browser could not be launched. executable doesn't exist",
        );
      },
    );
    expect(browserMissing.code).toBe(2);
    expect(browserMissing.payload.error.code).toBe('BROWSER_MISSING');
    expect(browserMissing.payload.error.hint).toBe(
      'Install Playwright Chromium with: npx playwright install chromium',
    );

    const navFailed = await runJsonError(
      ['--base', 'http://127.0.0.1:4173', '--head', 'http://127.0.0.1:4174', '--json'],
      async () => {
        throw new Error(
          'Failed to navigate to http://127.0.0.1:4173/: net::ERR_CONNECTION_REFUSED',
        );
      },
    );
    expect(navFailed.code).toBe(2);
    expect(navFailed.payload.error.code).toBe('NAVIGATION_FAILED');
    expect(navFailed.payload.error.hint).toBe(
      'Verify that both base and head servers are running over http: or https:.',
    );

    const runtimeErr = await runJsonError(
      ['--base', 'http://127.0.0.1:4173', '--head', 'http://127.0.0.1:4174', '--json'],
      async () => {
        throw new Error('Unexpected disk write failure');
      },
    );
    expect(runtimeErr.code).toBe(2);
    expect(runtimeErr.payload.error.code).toBe('RUNTIME_ERROR');
    expect(runtimeErr.payload.error.message).toContain('Unexpected disk write failure');
  });
});

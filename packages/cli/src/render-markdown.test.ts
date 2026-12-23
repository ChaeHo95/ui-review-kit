import type { ReviewReport } from '@ui-review-kit/core';
import { describe, expect, it } from 'vitest';
import {
  formatMarkdownCodeSpan,
  MARKDOWN_COMMENT_MARKER,
  renderMarkdownSummary,
} from './render-markdown.js';

function makeReport(overrides: Partial<ReviewReport> = {}): ReviewReport {
  return {
    schemaVersion: '0.1',
    createdAt: '2026-12-19T00:00:00.000Z',
    baseUrl: 'http://127.0.0.1:4173/',
    headUrl: 'http://127.0.0.1:4174/',
    routes: ['/', '/pricing'],
    viewports: [
      { name: 'desktop', width: 1440, height: 900 },
      { name: 'mobile', width: 375, height: 812 },
    ],
    summary: {
      totalChecks: 2,
      visualChanges: 1,
      newConsoleErrors: 1,
      newLayoutIssues: 2,
      networkRegressions: 1,
      status: 'fail',
    },
    results: [
      {
        route: '/',
        viewport: 'desktop',
        baseUrl: 'http://127.0.0.1:4173/',
        headUrl: 'http://127.0.0.1:4174/',
        screenshots: {
          baseDataUrl: '',
          headDataUrl: '',
          diffDataUrl: '',
          width: 1440,
          height: 900,
          diffPixels: 0,
          diffRatio: 0,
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
          baseDataUrl: '',
          headDataUrl: '',
          diffDataUrl: '',
          width: 532,
          height: 900,
          diffPixels: 1200,
          diffRatio: 0.1842,
        },
        newLayoutIssues: [
          {
            type: 'horizontal-overflow',
            selector: 'div.banner',
            detail: 'Element right edge (532px) exceeds viewport width (375px; scrollWidth=532px)',
          },
          {
            type: 'broken-image',
            selector: 'img.badge',
            detail: 'Broken image: /missing.png',
          },
        ],
        existingLayoutIssues: [],
        newConsoleIssues: [
          {
            level: 'error',
            source: 'console',
            message: 'TypeError: boom',
            fingerprint: 'console:TypeError: boom',
          },
          {
            level: 'warning',
            source: 'console',
            message: 'Non-fatal warning',
            fingerprint: 'console:Non-fatal warning',
          },
        ],
        existingConsoleIssues: [],
        networkDiff: {
          added: [],
          removed: [],
          statusChanged: [
            {
              method: 'GET',
              path: '/api/plans',
              baseStatus: 200,
              headStatus: 500,
              isRegression: true,
            },
          ],
          responseKeysChanged: [],
        },
      },
    ],
    ...overrides,
  };
}

describe('renderMarkdownSummary', () => {
  it('renders sticky marker, summary counts, and route table in plain English without forbidden punctuation or emojis', () => {
    const markdown = renderMarkdownSummary(makeReport());

    expect(markdown.startsWith(`${MARKDOWN_COMMENT_MARKER}\n`)).toBe(true);
    expect(markdown).toContain('## ui-review-kit summary');
    expect(markdown).toContain('Status: FAIL (2 checks)');
    expect(markdown).toContain('| Visual changes | 1 |');
    expect(markdown).toContain('| New layout issues | 2 |');
    expect(markdown).toContain('| New console errors | 1 |');
    expect(markdown).toContain('| Network regressions | 1 |');
    expect(markdown).toContain('| `/` | `desktop` | 0.00% | 0 | 0 | 0 | pass |');
    expect(markdown).toContain('| `/pricing` | `mobile` | 18.42% | 2 | 1 | 1 | fail |');

    expect(markdown).not.toMatch(/[\u2014\u00B7]/);
    expect(markdown).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(markdown).not.toMatch(/^- \*\*[^*]+:\*\*/m);
  });

  it('escapes pipe characters in routes and handles empty results cleanly', () => {
    const withPipe = renderMarkdownSummary(
      makeReport({
        summary: {
          totalChecks: 1,
          visualChanges: 0,
          newConsoleErrors: 0,
          newLayoutIssues: 0,
          networkRegressions: 0,
          status: 'pass',
        },
        results: [
          {
            ...makeReport().results[0]!,
            route: '/search?q=a|b',
          },
        ],
      }),
    );
    expect(withPipe).toContain('Status: PASS (1 check)');
    expect(withPipe).toContain('| `/search?q=a\\|b` | `desktop` | 0.00% | 0 | 0 | 0 | pass |');

    const empty = renderMarkdownSummary(
      makeReport({
        summary: {
          totalChecks: 0,
          visualChanges: 0,
          newConsoleErrors: 0,
          newLayoutIssues: 0,
          networkRegressions: 0,
          status: 'pass',
        },
        results: [],
      }),
    );
    expect(empty).toContain('No route checks were recorded.');
  });
});

describe('formatMarkdownCodeSpan', () => {
  it('leaves plain values as they were', () => {
    expect(formatMarkdownCodeSpan('/pricing')).toBe('`/pricing`');
    expect(formatMarkdownCodeSpan('/search?q=a|b')).toBe('`/search?q=a\\|b`');
    expect(formatMarkdownCodeSpan('')).toBe('` `');
  });

  it('uses a longer fence than any run of backticks in the value', () => {
    expect(formatMarkdownCodeSpan('/a`b')).toBe('``/a`b``');
    expect(formatMarkdownCodeSpan('/a``b')).toBe('```/a``b```');
    expect(formatMarkdownCodeSpan('/a`b``c')).toBe('```/a`b``c```');
  });

  it('pads a value that starts or ends with a backtick or holds only spaces', () => {
    expect(formatMarkdownCodeSpan('`edge`')).toBe('`` `edge` ``');
    expect(formatMarkdownCodeSpan('/a`')).toBe('`` /a` ``');
    expect(formatMarkdownCodeSpan('  ')).toBe('`    `');
  });

  it('keeps a table row in one line with one cell per column', () => {
    const routes = ['/a`b', '/a``b', '`edge`', '/a`|b', '/a\nb`c\r\nd'];
    const summary = renderMarkdownSummary(
      makeReport({
        results: routes.map((route) => ({ ...makeReport().results[0]!, route })),
      }),
    );
    const rows = summary.split('\n').filter((line) => line.includes('| `desktop` |'));
    expect(rows).toHaveLength(routes.length);
    for (const row of rows) {
      // GitHub splits a row on every pipe that has no backslash before it.
      expect(row.split(/(?<!\\)\|/)).toHaveLength(9);
      const cell = row.split(/(?<!\\)\|/)[1]!.trim();
      const fence = /^`+/.exec(cell)![0];
      expect(cell.endsWith(fence)).toBe(true);
      // The fence must not occur inside the value, or the code span would end early.
      const inner = cell.slice(fence.length, -fence.length);
      expect((inner.match(/`+/g) ?? []).every((run) => run.length !== fence.length)).toBe(true);
    }
    expect(rows[3]).toContain('| ``/a`\\|b`` |');
    expect(rows[4]).toContain('| ``/a b`c d`` |');
  });
});

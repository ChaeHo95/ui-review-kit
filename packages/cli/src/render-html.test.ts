import type { ReviewReport } from '@ui-review-kit/core';
import { describe, expect, it } from 'vitest';
import {
  VIEWER_PLACEHOLDER,
  linkLargeImages,
  reportHtmlParts,
  reportJsonParts,
  serializeForInlineScript,
} from './render-html.js';

const TEMPLATE = `<!doctype html><html><head>${VIEWER_PLACEHOLDER}</head><body></body></html>`;

function embeddedReport(html: string): ReviewReport & { failOn?: string } {
  const data = /window\.__UI_REVIEW_KIT_REPORT__=(.*);<\/script>/.exec(html)?.[1] ?? '';
  return JSON.parse(data) as ReviewReport & { failOn?: string };
}

function createReportWithUntrustedStrings(): ReviewReport {
  return {
    schemaVersion: '0.1',
    createdAt: '2026-12-19T00:00:00.000Z',
    baseUrl: 'http://127.0.0.1:4173/',
    headUrl: 'http://127.0.0.1:4174/',
    routes: ['/'],
    viewports: [{ name: 'desktop', width: 1440, height: 900 }],
    summary: {
      totalChecks: 1,
      visualChanges: 0,
      newConsoleErrors: 1,
      newLayoutIssues: 0,
      networkRegressions: 0,
      status: 'fail',
    },
    results: [
      {
        route: '/',
        viewport: 'desktop',
        baseUrl: 'http://127.0.0.1:4173/',
        headUrl: 'http://127.0.0.1:4174/',
        screenshots: {
          baseDataUrl: 'data:image/png;base64,AAAA',
          headDataUrl: 'data:image/png;base64,AAAA',
          diffDataUrl: 'data:image/png;base64,AAAA',
          width: 10,
          height: 10,
          diffPixels: 0,
          diffRatio: 0,
        },
        newLayoutIssues: [],
        existingLayoutIssues: [],
        newConsoleIssues: [
          {
            level: 'error',
            source: 'console',
            message: '</script><!-- xss & $& line\u2028sep\u2029end -->',
            fingerprint: 'console:xss',
          },
        ],
        existingConsoleIssues: [],
        networkDiff: {
          added: [],
          removed: [],
          statusChanged: [],
          responseKeysChanged: [],
        },
      },
    ],
  };
}

describe('render-html', () => {
  it('escapes dangerous inline script sequences and preserves exact JSON data', () => {
    const report = createReportWithUntrustedStrings();
    const serialized = serializeForInlineScript(report);

    expect(serialized).not.toContain('</script>');
    expect(serialized).not.toContain('<!--');
    expect(serialized).not.toContain('<');
    expect(serialized).not.toContain('>');
    expect(serialized).not.toContain('&');
    expect(serialized).not.toContain('\u2028');
    expect(serialized).not.toContain('\u2029');
    expect(serialized).toContain('\\u003c/script\\u003e');
    expect(serialized).toContain('\\u003c!--');
    expect(serialized).toContain('\\u2028');
    expect(serialized).toContain('\\u2029');

    const roundTripped = JSON.parse(serialized) as ReviewReport;
    expect(roundTripped).toEqual(report);
  });

  it('injects the escaped script safely without interpreting $& replacement tokens', () => {
    const report = createReportWithUntrustedStrings();
    const html = [...reportHtmlParts(TEMPLATE, report)].join('');

    expect(html).not.toContain(VIEWER_PLACEHOLDER);
    expect(html).toContain('<script>window.__UI_REVIEW_KIT_REPORT__=');
    expect(html).not.toContain('</script><!--');
    expect(html).toContain('$\\u0026');
    expect(html).toMatch(
      /^<!doctype html><html><head><script>.*<\/script><\/head><body><\/body><\/html>$/,
    );
  });

  it('writes the checks of a report one after the other', () => {
    const report = createReportWithUntrustedStrings();
    const [check] = report.results;
    // A route can look like the place where the checks belong.
    const other = { ...check!, route: '/"results": []' };
    for (const results of [[], [check!], [check!, other]]) {
      const full = { ...report, baseUrl: 'http://h/?"results": []', results };
      const json = [...reportJsonParts(full)];
      expect(json.join('')).toBe(JSON.stringify(full, null, 2) + '\n');
      // One string cannot hold the images of a large report, so no part has more than one check.
      expect(json.length).toBeGreaterThan(results.length);
      const html = [...reportHtmlParts(TEMPLATE, full, 'visual')];
      expect(html.length).toBeGreaterThan(results.length);
      const { failOn, ...embedded } = embeddedReport(html.join(''));
      expect(failOn).toBe('visual');
      expect(embedded.results.map((item) => item.route)).toEqual(results.map((item) => item.route));
    }
  });

  it('embeds the screenshot of an unchanged check once', () => {
    const report = createReportWithUntrustedStrings();
    const [check] = report.results;
    const shots = { ...check!.screenshots, baseDataUrl: 'data:base', headDataUrl: 'data:base' };
    report.results = [
      { ...check!, screenshots: shots },
      { ...check!, screenshots: { ...shots, headDataUrl: 'data:head' } },
    ];
    const { results } = embeddedReport([...reportHtmlParts(TEMPLATE, report)].join(''));
    expect(results.map((item) => item.screenshots.headDataUrl)).toEqual([undefined, 'data:head']);
    expect(report.results[0]!.screenshots.headDataUrl).toBe('data:base');
  });

  it('links the saved images when they are too large to embed', () => {
    const report = createReportWithUntrustedStrings();
    const images = [
      { base: '/out/images/a-base.png', head: '/x/a-head.png', diff: '/x/a-diff.png' },
    ];
    const size = 3 * report.results[0]!.screenshots.baseDataUrl.length;
    expect(linkLargeImages(report, images, size)).toBe(report);
    const linked = linkLargeImages(report, images, size - 1);
    expect(linked.results[0]!.screenshots).toEqual({
      ...report.results[0]!.screenshots,
      baseDataUrl: 'images/a-base.png',
      headDataUrl: 'images/a-head.png',
      diffDataUrl: 'images/a-diff.png',
    });
    expect(report.results[0]!.screenshots.baseDataUrl).toContain('base64');
  });

  it('throws when the viewer template lacks the placeholder comment', () => {
    const report = createReportWithUntrustedStrings();
    expect(() => [...reportHtmlParts('<html></html>', report)]).toThrow(
      /missing required injection/,
    );
  });
});

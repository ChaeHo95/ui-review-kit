import type { ReviewReport } from '@ui-review-kit/core';
import { describe, expect, it } from 'vitest';
import {
  VIEWER_PLACEHOLDER,
  renderReportHtml,
  serializeReportForInlineScript,
} from './render-html.js';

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
    const serialized = serializeReportForInlineScript(report);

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
    const template = `<!doctype html><html><head>${VIEWER_PLACEHOLDER}</head><body></body></html>`;
    const html = renderReportHtml(template, report);

    expect(html).not.toContain(VIEWER_PLACEHOLDER);
    expect(html).toContain('<script>window.__UI_REVIEW_KIT_REPORT__=');
    expect(html).not.toContain('</script><!--');
    expect(html).toContain('$\\u0026');
  });

  it('throws when the viewer template lacks the placeholder comment', () => {
    const report = createReportWithUntrustedStrings();
    expect(() => renderReportHtml('<html></html>', report)).toThrow(/missing required injection/);
  });
});

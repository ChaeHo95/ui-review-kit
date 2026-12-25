import { describe, expect, it } from 'vitest';
import { renderScenarioIndex } from './render-scenario-index.js';

describe('renderScenarioIndex', () => {
  const html = renderScenarioIndex([
    { role: 'guest', exitCode: 0, review: { checks: [{ captureWarnings: ['a', 'b'] }, {}] } },
    {
      role: 'member',
      exitCode: 1,
      statusMismatches: [
        { route: '/<b>x', viewport: 'mobile', side: 'head', expected: 403, actual: 200 },
        { route: '/y', viewport: 'mobile', side: 'base', expected: 403, actual: null },
      ],
      review: { checks: [] },
    },
    {
      role: 'admin',
      exitCode: 2,
      error: 'Run "x" & <script>alert(1)</script>',
      failure: {
        side: 'head',
        step: 2,
        action: 'click',
        reason: 'TIMEOUT',
        route: '/z',
        viewport: 'desktop',
        hint: "Check the 'button'",
      },
    },
  ]);

  it('links each saved report and leaves out a role without a new one', () => {
    expect(html).toContain('href="./guest/report.html"');
    expect(html).toContain('href="./member/report.html"');
    expect(html).not.toContain('./admin/report.html');
    expect(html).toContain('1 passed, 1 failed, 1 not verified');
    expect(html).toContain('2 capture warnings');
  });

  it('names a single warning in the singular', () => {
    const one = renderScenarioIndex([
      { role: 'guest', exitCode: 0, review: { checks: [{ captureWarnings: ['a'] }] } },
    ]);
    expect(one).toContain('1 capture warning. Read it in the report.');
    expect(html).toContain('2 capture warnings. Read them in the report.');
  });

  it('says why a role failed', () => {
    const visual = { changed: true, diffPixels: 25433, diffRatio: 0.0835 };
    const page = renderScenarioIndex([
      {
        role: 'admin',
        exitCode: 1,
        review: {
          checks: [
            {
              route: '/<b>w',
              viewport: 'mobile',
              visual,
              layout: {
                horizontalOverflow: { offendingSelectors: ['dialog'] },
                brokenImages: ['a'],
              },
              console: [
                { source: 'console', level: 'error', message: 'secret message' },
                { source: 'console', level: 'warning', message: 'w' },
              ],
              network: { regressions: [{ pathname: '/api' }] },
            },
            { route: '/same', viewport: 'mobile', visual: { ...visual, changed: false } },
          ],
        },
      },
    ]);
    expect(page).toContain('<h3>Failed checks (1)</h3>');
    expect(page).toContain(
      '/&#60;b&#62;w, mobile: 25,433 pixels differ (8.35%), 2 layout issues, 1 console error, 1 network regression',
    );
    expect(page).not.toContain('/same');
    expect(page).not.toContain('secret message');
    expect(html).not.toContain('Failed checks');
  });

  it('escapes dynamic text and loads nothing', () => {
    expect(html).toContain('/&#60;b&#62;x');
    expect(html).toContain('HTTP 200, expected 403');
    expect(html).toContain('no HTTP status, expected 403');
    expect(html).toContain('&#60;script&#62;alert(1)');
    expect(html).toContain('Step 2 (click) on head stopped with TIMEOUT at /z, desktop.');
    expect(html).not.toMatch(/<script|<b>x|src=|https?:/);
  });
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkAuditPage, checkDemoPage, checkScenarioPages } from './build-demo-report.mjs';

const image = 'data:image/png;base64,AAAA/home/AAAA/Users/AAAA';

function page({ note = '', status = 'fail' } = {}) {
  const result = (route, viewport, extra = {}) => ({
    route,
    viewport,
    screenshots: { changed: true, baseDataUrl: image },
    newLayoutIssues: [],
    newConsoleIssues: [],
    networkDiff: { statusChanged: [] },
    ...extra,
  });
  const report = {
    note,
    summary: { status },
    results: [
      result('/', 'desktop'),
      result('/', 'mobile'),
      result('/pricing', 'desktop', {
        newConsoleIssues: [{}],
        networkDiff: { statusChanged: [{}] },
      }),
      result('/pricing', 'mobile', {
        newLayoutIssues: [{ type: 'horizontal-overflow' }, { type: 'broken-image' }],
      }),
    ],
  };
  return (
    '<!doctype html><html><body><div id="root"></div><script>window.__UI_REVIEW_KIT_REPORT__=' +
    JSON.stringify(report) +
    ';</script></body></html>\n'
  );
}

test('accepts a report with every finding kind and ignores screenshot data', () => {
  assert.equal(checkDemoPage(page(), []).results.length, 4);
});

test('rejects local paths outside screenshot data', () => {
  for (const note of ['/Users/name/app', '/home/runner/work', 'C:\\Users\\name', '/srv/checkout']) {
    assert.throws(() => checkDemoPage(page({ note }), ['/srv/checkout']), /local path fragment/);
  }
});

test('rejects a page without report data or without the expected findings', () => {
  assert.throws(() => checkDemoPage('<!doctype html><div id="root"></div></html>', []), /embed/);
  assert.throws(() => checkDemoPage(page({ status: 'pass' }), []));
});

const auditPage = (extra = '') =>
  `<!doctype html><html><body><img src="${image}"><h3>Violations (1)</h3><p>color-contrast</p>` +
  `<code>.eyebrow-badge</code><a href="https://dequeuniversity.com/rules">Guide</a>${extra}</body></html>\n`;

test('accepts a page review with the contrast finding', () => {
  checkAuditPage(auditPage(), []);
});

test('rejects a page review without the finding, with a local path or with an outside file', () => {
  assert.throws(() => checkAuditPage(auditPage().replace('color-contrast', ''), []), /contrast/);
  assert.throws(() => checkAuditPage(auditPage('/srv/checkout'), ['/srv/checkout']), /local path/);
  for (const tag of [
    '<script src="https://example.com/a.js"></script>',
    '<link rel="stylesheet" href="a.css">',
    '<img src="images/a.png">',
  ])
    assert.throws(() => checkAuditPage(auditPage(tag), []), /another file/);
});

function scenario(change = () => undefined) {
  const results = [
    { role: 'guest', exitCode: 0 },
    {
      role: 'viewer',
      exitCode: 1,
      statusMismatches: [{ side: 'head', expected: 403, actual: 200 }],
    },
    {
      role: 'admin',
      exitCode: 1,
      review: { checks: [{ layout: { horizontalOverflow: { viewportWidth: 375 } } }] },
    },
  ];
  const pages = {
    'index.html':
      '<!doctype html><html>' +
      results.map(({ role }) => `<a href="./${role}/report.html">${role}</a>`).join('') +
      '</html>',
    ...Object.fromEntries(results.map(({ role }) => [`${role}/report.html`, page()])),
  };
  const run = { result: { exitCode: 1, results }, pages };
  change(run);
  return run;
}

test('accepts role results with one pass, one wrong status and one wide dialog', () => {
  const { result, pages } = scenario();
  checkScenarioPages(result, pages, []);
});

test('rejects role results with another outcome, a broken link or a local path', () => {
  for (const [change, message] of [
    [({ result }) => (result.results[0].exitCode = 1), /guest/],
    [({ result }) => (result.results[1].statusMismatches = []), /viewer/],
    [({ result }) => (result.results[2].review.checks = []), /admin/],
    [({ pages }) => delete pages['admin/report.html'], /admin\/report\.html/],
    [({ pages }) => (pages['viewer/report.html'] = page({ note: '/home/runner' })), /local path/],
  ]) {
    const { result, pages } = scenario(change);
    assert.throws(() => checkScenarioPages(result, pages, []), message);
  }
});

test('the Pages workflow starts only from main or by hand', () => {
  const workflow = readFileSync('.github/workflows/pages.yml', 'utf8');
  const triggers = workflow.slice(workflow.indexOf('\non:\n'), workflow.indexOf('\npermissions:'));
  // A release made with the workflow token starts no workflow, and the Pages environment
  // accepts the default branch only. A release trigger would never deploy.
  assert.deepEqual(
    [...triggers.matchAll(/^ {2}(\w+):/gm)].map((match) => match[1]),
    ['workflow_dispatch', 'push'],
  );
  assert.match(triggers, /branches:\n\s+- main\n/);
});

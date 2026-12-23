import assert from 'node:assert/strict';
import test from 'node:test';
import { checkDemoPage } from './build-demo-report.mjs';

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

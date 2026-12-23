import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

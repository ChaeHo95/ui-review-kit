// Opens real report.html files produced by the built CLI and checks the viewer itself:
// layout at three window widths, console and network silence, and overlay pixel alignment.
// Requires "pnpm run build" and Playwright Chromium.

// These names are only used inside callbacks that Playwright runs in the browser page.
/* global document, window, getComputedStyle */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readEmbeddedReport } from './build-demo-report.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const coreDir = path.join(repoRoot, 'packages/core');
const cliBinPath = path.join(repoRoot, 'packages/cli/dist/index.js');
const requireFromCore = createRequire(path.join(coreDir, 'package.json'));
const { PNG } = requireFromCore('pngjs');
const { chromium } = requireFromCore('playwright');

const WINDOW_SIZES = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 768, height: 900 },
];
const large = process.argv.includes('--large');
const MANY_ROUTES = Array.from({ length: large ? 100 : 30 }, (_, index) => `/item-${index}`);

function page(body, extraHead = '') {
  return `<!doctype html><html><head><meta charset="utf-8"><title>fixture</title><style>body{margin:0;font-family:sans-serif}${extraHead}</style></head><body>${body}</body></html>`;
}

// One fixture site with a base and a head variant per scenario.
function renderFixture(variant, pathname) {
  const isHead = variant === 'head';
  if (pathname === '/normal') {
    return page(
      `<header style="height:60px;background:#123;color:#fff">Header</header>
       <main style="height:1400px;padding:20px">
         <button style="width:160px;height:48px;background:${isHead ? '#c00' : '#06c'};color:#fff;border:0">Buy</button>
       </main>`,
    );
  }
  if (pathname === '/grow') {
    return page(
      `${isHead ? '<div style="height:40px;background:#fc0">Promo banner</div>' : ''}
       <div style="height:300px;background:#eef">Hero</div>
       <div style="height:500px;background:#fff">Body text block</div>
       ${isHead ? '<div style="width:1700px;height:120px;background:#0a7">Wide footer</div>' : ''}`,
    );
  }
  if (pathname === '/dark') {
    return page(
      `<div style="height:700px;background:#0b0f14;color:#eee;padding:24px">
         <p style="margin:0 0 0 ${isHead ? 3 : 0}px">Dark page text that shifts slightly</p>
       </div>`,
    );
  }
  if (pathname.startsWith('/item-')) {
    const index = Number(pathname.slice('/item-'.length));
    const broken = isHead && index % 3 === 0;
    return page(
      `<h1 style="margin:16px">Item ${index}</h1>
       <div style="margin:16px;width:${isHead && index % 2 === 0 ? 1900 : 300}px;height:80px;background:#9cf" class="card-${index}"></div>
       ${broken ? '<img src="/missing.png" width="40" height="40" alt="badge">' : ''}
       <script>
         ${isHead && index % 4 === 0 ? `console.error(${JSON.stringify(`Item ${index} failed to load\n` + '    at render (app.js:10:4)\n'.repeat(14))});` : ''}
         fetch('/api/item?id=${index}').catch(() => undefined);
       </script>`,
    );
  }
  return undefined;
}

function startFixtureServer(variant) {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/api/item') {
      const failing = variant === 'head' && Number(url.searchParams.get('id')) % 5 === 0;
      response.statusCode = failing ? 500 : 200;
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(failing ? { error: 'boom' } : { id: 1, price: 10 }));
      return;
    }
    const html = renderFixture(variant, url.pathname);
    if (html === undefined) {
      response.statusCode = 404;
      response.end('not found');
      return;
    }
    response.setHeader('Content-Type', 'text/html');
    response.end(html);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, url: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

function runCli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliBinPath, ...args], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += String(chunk)));
    child.stderr.on('data', (chunk) => (output += String(chunk)));
    child.once('error', reject);
    child.once('exit', (code) => resolve({ code, output }));
  });
}

function rectsOf(locator) {
  return locator.evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }),
  );
}

function assertClose(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) <= 0.51, `${message}: expected ${expected}, got ${actual}`);
}

async function assertLayout(viewerPage, label) {
  const metrics = await viewerPage.evaluate(() => {
    const overflowing = [];
    for (const selector of [
      '.topbar',
      '.sidebar',
      '.detail-pane',
      '.visual-toolbar',
      '.visual-subbar',
      '.tabs-bar',
      '.detail-header',
    ]) {
      for (const element of document.querySelectorAll(selector)) {
        const rect = element.getBoundingClientRect();
        if (rect.right > window.innerWidth + 0.5 || rect.left < -0.5) {
          overflowing.push(selector);
        }
      }
    }
    // Controls inside one toolbar must not overlap each other.
    const overlaps = [];
    for (const bar of document.querySelectorAll('.visual-toolbar, .visual-subbar, .topbar-row')) {
      const boxes = Array.from(bar.querySelectorAll('button, input, .zoom-readout')).map((el) =>
        el.getBoundingClientRect(),
      );
      for (let a = 0; a < boxes.length; a += 1) {
        for (let b = a + 1; b < boxes.length; b += 1) {
          const overlapX =
            Math.min(boxes[a].right, boxes[b].right) - Math.max(boxes[a].left, boxes[b].left);
          const overlapY =
            Math.min(boxes[a].bottom, boxes[b].bottom) - Math.max(boxes[a].top, boxes[b].top);
          if (overlapX > 1 && overlapY > 1) {
            overlaps.push(`${bar.className}:${a}/${b}`);
          }
        }
      }
    }
    const stage = document.querySelector('.stage-area')?.getBoundingClientRect();
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      overflowing,
      overlaps,
      stageHeight: stage?.height ?? null,
      stageBottom: stage?.bottom ?? null,
      innerHeight: window.innerHeight,
    };
  });
  assert.equal(metrics.scrollWidth, metrics.innerWidth, `${label}: horizontal scroll`);
  assert.deepEqual(metrics.overflowing, [], `${label}: elements past the window edge`);
  assert.deepEqual(metrics.overlaps, [], `${label}: overlapping controls`);
  return metrics;
}

// Checks that base, head, mask, and region boxes share one coordinate system at the current zoom.
async function assertStageAlignment(viewerPage, report, checkIndex, label) {
  const shots = report.results[checkIndex].screenshots;
  const zoom =
    Number.parseInt(await viewerPage.locator('.zoom-readout').first().innerText(), 10) / 100;
  const canvases = await viewerPage.locator('.stage-canvas').evaluateAll((elements) =>
    elements.map((element) => {
      const toRect = (node) => {
        const rect = node.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      };
      const all = (selector) => Array.from(element.querySelectorAll(selector)).map(toRect);
      return {
        canvas: toRect(element),
        masks: all('.diff-mask-overlay'),
        base: all('.shot--base img'),
        head: all('.shot--head img'),
        boxes: all('.region-box'),
      };
    }),
  );
  assert.ok(canvases.length > 0, `${label}: no stage canvas`);
  const regions = shots.regions ?? [];
  let boxCount = 0;

  for (const [paneIndex, pane] of canvases.entries()) {
    const where = `${label} pane ${paneIndex}`;
    const { canvas } = pane;
    const exactZoom = canvas.width / shots.width;
    assert.ok(Math.abs(exactZoom - zoom) < 0.006, `${where}: zoom readout ${zoom} vs ${exactZoom}`);
    assertClose(canvas.height, shots.height * exactZoom, `${where}: canvas height`);

    for (const mask of pane.masks) {
      assertClose(mask.x, canvas.x, `${where}: mask x`);
      assertClose(mask.y, canvas.y, `${where}: mask y`);
      assertClose(mask.width, canvas.width, `${where}: mask width`);
      assertClose(mask.height, canvas.height, `${where}: mask height`);
    }
    for (const [side, width, height] of [
      ['base', shots.baseWidth, shots.baseHeight],
      ['head', shots.headWidth, shots.headHeight],
    ]) {
      for (const image of pane[side]) {
        assertClose(image.x, canvas.x, `${where}: ${side} x`);
        assertClose(image.y, canvas.y, `${where}: ${side} y`);
        assertClose(image.width, width * exactZoom, `${where}: ${side} width`);
        assertClose(image.height, height * exactZoom, `${where}: ${side} height`);
      }
    }
    for (const [index, box] of pane.boxes.slice(0, regions.length).entries()) {
      const region = regions[index];
      assertClose(box.x, canvas.x + region.x * exactZoom - 4, `${where}: region ${index} x`);
      assertClose(box.y, canvas.y + region.y * exactZoom - 4, `${where}: region ${index} y`);
      assertClose(box.width, region.width * exactZoom + 8, `${where}: region ${index} width`);
      assertClose(box.height, region.height * exactZoom + 8, `${where}: region ${index} height`);
    }
    boxCount += pane.boxes.length;
  }
  return boxCount;
}

async function readPixel(viewerPage, x, y) {
  const buffer = await viewerPage.screenshot({ clip: { x, y, width: 1, height: 1 } });
  const { data } = PNG.sync.read(buffer);
  return [data[0], data[1], data[2]];
}

// At 1:1 the rendered mask must light up exactly the pixels the diff PNG marks as changed.
async function assertMaskPixels(viewerPage, diffPng, label) {
  const diff = PNG.sync.read(diffPng);
  const alphaAt = (x, y) => diff.data[(y * diff.width + x) * 4 + 3];
  let changed;
  let unchanged;
  for (let y = 1; y < diff.height - 1 && !(changed && unchanged); y += 1) {
    for (let x = 1; x < diff.width - 1; x += 1) {
      if (!changed && alphaAt(x, y) === 255 && alphaAt(x - 1, y) === 0) {
        // The left edge of a changed run: its left neighbor must stay background.
        changed = { x, y };
        unchanged = { x: x - 1, y };
        break;
      }
    }
  }
  assert.ok(changed && unchanged, `${label}: diff PNG has no changed pixel with a clear neighbor`);

  await viewerPage.getByRole('button', { name: 'Overlay', exact: true }).click();
  await viewerPage.getByRole('button', { name: 'Mask only', exact: true }).click();
  await viewerPage.getByRole('button', { name: '1:1', exact: true }).click();
  const viewport = viewerPage.locator('.stage-viewport').first();
  await viewport.evaluate((element, point) => {
    element.scrollLeft = Math.max(0, point.x - 100);
    element.scrollTop = Math.max(0, point.y - 100);
  }, changed);
  const [canvas] = await rectsOf(viewerPage.locator('.stage-canvas'));
  assert.equal(canvas.width, diff.width, `${label}: 1:1 canvas width`);
  assert.equal(canvas.height, diff.height, `${label}: 1:1 canvas height`);
  assert.deepEqual(
    await readPixel(viewerPage, canvas.x + changed.x, canvas.y + changed.y),
    [236, 72, 153],
    `${label}: changed pixel (${changed.x}, ${changed.y}) is not painted`,
  );
  assert.deepEqual(
    await readPixel(viewerPage, canvas.x + unchanged.x, canvas.y + unchanged.y),
    [13, 17, 23],
    `${label}: pixel left of the change is painted`,
  );
  await viewerPage.getByRole('button', { name: 'On Head', exact: true }).click();
  await viewerPage.getByRole('button', { name: 'Fit', exact: true }).click();
}

// The position marks on the minimap are excluded: the region list and the bracket keys reach
// the same regions.
async function smallButtons(page) {
  return page
    .locator('button:visible:not(.minimap-mark)')
    .evaluateAll((elements) =>
      elements
        .map((el) => [el.className.split(' ')[0], Math.round(el.getBoundingClientRect().height)])
        .filter(([, height]) => height < 24),
    );
}

async function checkNarrowTabs(page) {
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.locator('#tab-visual').click();
    assert.deepEqual(await smallButtons(page), [], 'Small buttons on Visual at ' + width);
    await page.locator('#tab-visual').focus();
    await page.keyboard.press('5');
    await page.locator('#tab-network[aria-selected="true"]').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'tab-network');
    for (const id of ['network', 'issues']) {
      await page.locator('#tab-' + id).click();
      await page.locator('.diff-row--regression').first().waitFor();
      const clipped = await page
        .locator('.tabs-bar, .table-scroll')
        .evaluateAll((elements) =>
          elements.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className),
        );
      assert.deepEqual(clipped, [], 'Clipped controls at ' + width);
      assert.deepEqual(await smallButtons(page), [], 'Small buttons on ' + id + ' at ' + width);
    }
  }
}

// Windows high contrast replaces every background color, so a selected control needs its own.
async function checkForcedColors(page) {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.locator('#tab-visual').click();
  for (const mode of ['Overlay', 'Slider', 'Side by side', 'Blink']) {
    await page.getByRole('button', { name: mode, exact: true }).click();
    const problems = await page.evaluate(() => {
      const selected = '[aria-pressed="true"], [aria-selected="true"], [aria-current="true"]';
      const probe = document.body.appendChild(document.createElement('span'));
      probe.style = 'forced-color-adjust: none; background: Highlight; color: HighlightText';
      const { backgroundColor, color } = getComputedStyle(probe);
      probe.remove();
      const found = [];
      for (const control of document.querySelectorAll(
        '[aria-pressed], [role="tab"], .route-item',
      )) {
        const highlighted = getComputedStyle(control).backgroundColor === backgroundColor;
        if (highlighted !== control.matches(selected)) found.push(control.textContent);
        // Text without a background of its own needs the matching text color.
        const plain = [control, ...control.querySelectorAll('*')].filter(
          (element) =>
            [...element.childNodes].some((node) => node.nodeType === 3 && node.data.trim()) &&
            (element === control ||
              getComputedStyle(element).backgroundColor === 'rgba(0, 0, 0, 0)'),
        );
        if (highlighted && plain.some((element) => getComputedStyle(element).color !== color))
          found.push(`text of ${control.textContent}`);
      }
      // The swatch of a color change can have the color of the page.
      const marks = document.querySelectorAll('.diff-swatch:not(.color-changes *), .minimap-mark');
      const canvas = getComputedStyle(document.body).backgroundColor;
      for (const mark of marks)
        if (getComputedStyle(mark).backgroundColor === canvas) found.push(mark.className);
      return marks.length ? found : ['no marks'];
    });
    assert.deepEqual(problems, [], `forced colors, ${mode}`);
  }
}

// WCAG 4.1.3: a screen reader hears about a change away from the focus, and the focus stays on a
// button that reaches its last step.
async function checkAnnouncements(page) {
  const spoken = page.locator('.announcement[role="status"]');
  const next = page.getByRole('button', { name: 'Next check' });
  const position = page.locator('.check-position');
  const total = Number((await position.textContent()).split('/')[1]);
  assert.ok(total > 1);
  // The page draws "1 / 60". A screen reader gets words instead.
  const title = await page.locator('.detail-title-row').ariaSnapshot();
  assert.ok(title.includes(`Check 1 of ${total}`) && !title.includes(`1 / ${total}`), title);
  assert.equal(await spoken.textContent(), '');
  await next.focus();
  for (let check = 2; check <= total; check += 1) {
    await page.keyboard.press('Enter');
    const route = await page.locator('.detail-header h2').textContent();
    await expectText(spoken, new RegExp(`^${route}, [\\w ]+, (pass|warn|fail)$`));
    assert.equal(await position.textContent(), `${check} / ${total}`);
  }
  assert.equal(await next.getAttribute('aria-disabled'), 'true');
  assert.equal(await next.evaluate((button) => button === document.activeElement), true);
  await page.keyboard.press('4');
  await expectText(spoken, /^Console tab$/);
  await page.getByRole('button', { name: 'Copy base URL' }).click();
  await expectText(spoken, /^(Copied base URL|Copy failed)$/);
}

async function expectText(locator, pattern) {
  const deadline = Date.now() + 5000;
  let text = await locator.textContent();
  while (!pattern.test(text) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    text = await locator.textContent();
  }
  assert.match(text, pattern);
}

// WCAG 1.4.12: a reader can widen the spacing of the text without losing any of it.
async function checkTextSpacing(page) {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addStyleTag({
    content:
      '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important }',
  });
  for (const id of ['visual', 'issues', 'layout', 'console', 'network']) {
    await page.locator('#tab-' + id).click();
    const cut = await page.evaluate(() =>
      [...document.querySelectorAll('.topbar *, .detail-pane *')]
        .filter(
          (element) =>
            /hidden|clip/.test(getComputedStyle(element).overflowX) &&
            element.clientWidth > 0 &&
            element.scrollWidth > element.clientWidth + 1 &&
            // Text for screen readers takes one pixel at any spacing.
            !element.matches('.spoken') &&
            element.innerText?.trim(),
        )
        .map((element) => element.innerText),
    );
    assert.deepEqual(cut, [], `text spacing, ${id}`);
  }
}

const tempDir = mkdtempSync(path.join(tmpdir(), 'ui-review-kit-viewer-'));
const [base, head] = await Promise.all([startFixtureServer('base'), startFixtureServer('head')]);
const browser = await chromium.launch();
// The scenarios are independent, so they run at the same time, the slowest first. The same number
// of checks runs at once inside each comparison.
const concurrency = availableParallelism() >= 8 ? 6 : 3;

test('shows real reports without layout or console problems', { concurrency }, async (t) => {
  t.after(async () => {
    await browser.close();
    base.server.close();
    head.server.close();
    rmSync(tempDir, { recursive: true, force: true });
  });
  const scenarios = [
    {
      name: 'many-regressions',
      head: head.url,
      routes: MANY_ROUTES.join(','),
      exit: 1,
      status: 'fail',
    },
    { name: 'normal', head: head.url, routes: '/normal,/dark', exit: 0, status: 'warn' },
    // The wide footer is a real horizontal overflow, so this run fails the default policy.
    { name: 'size-mismatch', head: head.url, routes: '/grow', exit: 1, status: 'fail' },
    { name: 'all-pass', head: base.url, routes: '/normal,/dark,/grow', exit: 0, status: 'pass' },
  ];

  const checkScenario = async (scenario) => {
    const started = performance.now();
    const outDir = path.join(tempDir, scenario.name);
    const run = await runCli([
      '--base',
      base.url,
      '--head',
      scenario.head,
      '--routes',
      scenario.routes,
      '--concurrency',
      String(concurrency),
      '--out',
      outDir,
    ]);
    assert.equal(run.code, scenario.exit, `${scenario.name}: exit code\n${run.output}`);
    const report = JSON.parse(readFileSync(path.join(outDir, 'report.json'), 'utf8'));
    assert.equal(report.summary.status, scenario.status, `${scenario.name}: summary status`);
    const html = readFileSync(path.join(outDir, 'report.html'), 'utf8');
    if (large) {
      assert.equal(report.results.length, 200);
      console.log(
        JSON.stringify({
          checks: report.results.length,
          htmlBytes: Buffer.byteLength(html),
          captureAndReadMs: Math.round(performance.now() - started),
        }),
      );
    }
    assert.ok(!/<link[^>]+href="https?:/i.test(html), `${scenario.name}: external stylesheet`);
    assert.ok(!/<script[^>]+src=/i.test(html), `${scenario.name}: external script`);

    const checkWindow = async (size) => {
      const label = `${scenario.name}@${size.width}`;
      const context = await browser.newContext({ viewport: size });
      await context.setOffline(true);
      const viewerPage = await context.newPage();
      const problems = [];
      const requests = [];
      viewerPage.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
      viewerPage.on('console', (message) => {
        if (message.type() === 'error' || message.type() === 'warning') {
          problems.push(`console ${message.type()}: ${message.text()}`);
        }
      });
      viewerPage.on('request', (request) => {
        const url = request.url();
        if (!url.startsWith('file:') && !url.startsWith('data:')) {
          requests.push(url);
        }
      });

      await viewerPage.goto(pathToFileURL(path.join(outDir, 'report.html')).href);
      await viewerPage.waitForSelector('.stage-canvas');
      const layout = await assertLayout(viewerPage, label);
      assert.ok(layout.stageHeight >= 220, `${label}: stage is only ${layout.stageHeight}px tall`);
      assert.ok(
        layout.stageBottom <= layout.innerHeight + 0.5,
        `${label}: stage runs past the window bottom`,
      );
      assert.equal(await viewerPage.locator('.route-item').count(), report.results.length);

      if (scenario.name === 'all-pass') {
        assert.ok((await viewerPage.locator('.notice--success').innerText()).includes('passed'));
        assert.equal(
          await viewerPage
            .getByRole('button', { name: 'Slider', exact: true })
            .getAttribute('aria-pressed'),
          'true',
        );
        await viewerPage.getByRole('button', { name: /^Failed \(0\)$/ }).click();
        assert.ok(
          (await viewerPage.locator('.detail-pane').innerText()).includes(
            'No checks match the current filters',
          ),
        );
        await assertLayout(viewerPage, `${label} empty`);
        await viewerPage
          .locator('.detail-pane')
          .getByRole('button', { name: 'Clear filters' })
          .click();
      } else {
        // The first check has changed pixels, so the stage opens in Overlay.
        assert.equal(
          await viewerPage
            .getByRole('button', { name: 'Overlay', exact: true })
            .getAttribute('aria-pressed'),
          'true',
        );
        const boxCount = await assertStageAlignment(viewerPage, report, 0, `${label} fit`);
        assert.ok(boxCount > 0, `${label}: no region boxes`);
        await viewerPage.getByRole('button', { name: 'Side by side', exact: true }).click();
        await viewerPage.getByRole('button', { name: 'Highlight diff', exact: true }).click();
        await assertStageAlignment(viewerPage, report, 0, `${label} side-by-side`);
        await assertLayout(viewerPage, `${label} side-by-side`);
        await viewerPage.getByRole('button', { name: '1:1', exact: true }).click();
        await assertStageAlignment(viewerPage, report, 0, `${label} 1:1`);
        await assertLayout(viewerPage, `${label} 1:1`);

        // Scrolling one pane moves the other to the same offset.
        const panes = viewerPage.locator('.stage-viewport');
        await panes.first().evaluate((element) => {
          element.scrollTop = 120;
        });
        await viewerPage.waitForFunction(
          () => document.querySelectorAll('.stage-viewport')[1]?.scrollTop === 120,
        );

        if (size.width === 1440) {
          const diffPng = Buffer.from(
            report.results[0].screenshots.diffDataUrl.split(',')[1] ?? '',
            'base64',
          );
          await assertMaskPixels(viewerPage, diffPng, label);
        }
      }

      if (scenario.name === 'size-mismatch') {
        const shots = report.results[0].screenshots;
        assert.ok(shots.headHeight > shots.baseHeight && shots.headWidth > shots.baseWidth);
        const text = await viewerPage.locator('.panel--visual').innerText();
        assert.ok(
          text.includes(`Size: ${shots.baseWidth}x${shots.baseHeight}`),
          `${label}: size bar`,
        );
        assert.ok(text.includes('Overflow: +'), `${label}: overflow badge`);
        await viewerPage.getByRole('button', { name: 'Slider', exact: true }).click();
        assert.ok(
          (await viewerPage.locator('.shot--base .padding-label').first().innerText()).startsWith(
            'Not in base',
          ),
        );
        await assertLayout(viewerPage, `${label} slider`);

        // A report with very large screenshots links its files in place of embedding them.
        const linked = readEmbeddedReport(html);
        for (const { viewport, screenshots } of linked.results) {
          for (const kind of ['base', 'head', 'diff']) {
            screenshots[`${kind}DataUrl`] = `images/grow-${viewport}-${kind}.png`;
          }
        }
        const linkedFile = path.join(outDir, `linked-${size.width}.html`);
        const [viewer] = html.split('<script>window.__UI_REVIEW_KIT_REPORT__=');
        const rest = html.slice(html.indexOf(';</script>', viewer.length));
        writeFileSync(
          linkedFile,
          `${viewer}<script>window.__UI_REVIEW_KIT_REPORT__=${JSON.stringify(linked)}${rest}`,
        );
        await viewerPage.goto(pathToFileURL(linkedFile).href);
        await viewerPage.waitForFunction(
          () => document.images.length > 1 && [...document.images].every((image) => image.complete),
        );
        assert.deepEqual(
          await viewerPage.evaluate(() => [
            ...new Set([...document.images].map((image) => image.naturalWidth)),
          ]),
          [shots.width],
          `${label}: linked screenshots`,
        );
        await viewerPage.goBack();
      }

      if (scenario.name === 'many-regressions') {
        assert.equal(report.results.length, MANY_ROUTES.length * 2);
        // The sidebar list scrolls on its own; the document does not grow.
        const list = await viewerPage.locator('.route-list').evaluate((element) => ({
          scrolls: element.scrollHeight > element.clientHeight,
          documentHeight: document.documentElement.scrollHeight,
          innerHeight: window.innerHeight,
        }));
        assert.ok(list.scrolls, `${label}: route list does not scroll`);
        assert.equal(list.documentHeight, list.innerHeight, `${label}: document grew`);

        await viewerPage.locator('body').click({ position: { x: 5, y: 5 } });
        await viewerPage.keyboard.press('j');
        await viewerPage.keyboard.press('j');
        assert.equal(
          await viewerPage.locator('.check-position').innerText(),
          `3 / ${report.results.length}`,
        );
        assert.ok(
          await viewerPage.locator('.route-item--active').evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const parent = element.closest('.route-list').getBoundingClientRect();
            return rect.top >= parent.top - 1 && rect.bottom <= parent.bottom + 1;
          }),
          `${label}: active check is scrolled out of view`,
        );

        if (size.width === 1440) {
          const search = viewerPage.getByLabel('Filter routes');
          await search.fill('/item-2');
          await viewerPage.locator('.route-item').last().click();
          const selected = await viewerPage
            .locator('.route-item--active')
            .getAttribute('data-check-index');
          await search.fill('');
          await viewerPage
            .locator('.route-item')
            .nth(report.results.length - 1)
            .waitFor({ state: 'attached' });
          assert.equal(
            await viewerPage.locator('.route-item--active').getAttribute('data-check-index'),
            selected,
          );
          await viewerPage.waitForFunction(
            () => {
              const item = document.querySelector('.route-item--active');
              const bounds = item.closest('.route-list').getBoundingClientRect();
              const rect = item.getBoundingClientRect();
              return rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1;
            },
            undefined,
            { timeout: 2500 },
          );
          assert.equal(await search.evaluate((el) => document.activeElement === el), true);
          await viewerPage.keyboard.press('Escape');
          await viewerPage.keyboard.press('k');
          await viewerPage.locator('.route-item--active:focus').waitFor({ timeout: 2500 });
          assert.equal(
            await viewerPage.locator('.check-position').innerText(),
            Number(selected) + ' / ' + report.results.length,
          );
          for (const position of [2, report.results.length]) {
            await viewerPage
              .locator('.route-item')
              .nth(position - 1)
              .click();
            for (const width of [640, 390, 320, 390, 768, size.width]) {
              await viewerPage.setViewportSize({ width, height: size.height });
              await viewerPage.waitForFunction(
                () => {
                  const active = document.querySelector('.route-item--active');
                  const rect = active.getBoundingClientRect();
                  const list = active.closest('.route-list').getBoundingClientRect();
                  return (
                    rect.top >= list.top - 1 &&
                    rect.bottom <= list.bottom + 1 &&
                    rect.left >= list.left - 1 &&
                    rect.right <= list.right + 1
                  );
                },
                undefined,
                { timeout: 2500 },
              );
              assert.equal(
                await viewerPage.locator('.check-position').innerText(),
                position + ' / ' + report.results.length,
              );
            }
          }
        }
        for (const key of ['2', '3', '4', '5']) {
          await viewerPage.keyboard.press(key);
          await assertLayout(viewerPage, `${label} tab ${key}`);
        }
        assert.equal(
          await viewerPage.getByRole('tab', { name: /Network/ }).getAttribute('aria-selected'),
          'true',
        );
        await viewerPage.locator('input[type="search"]').fill('item-25');
        assert.equal(await viewerPage.locator('.route-item').count(), 2);
        await viewerPage.keyboard.press('Escape');
        await viewerPage.locator('body').click({ position: { x: 5, y: 5 } });
        await viewerPage.keyboard.press('?');
        await viewerPage.waitForSelector('[role="dialog"]');
        await assertLayout(viewerPage, `${label} help`);
        await viewerPage.keyboard.press('Escape');
      }

      // Hiding the check list gives the comparison the full width.
      const widthWithList = (await rectsOf(viewerPage.locator('.detail-pane')))[0].width;
      await viewerPage.getByRole('button', { name: 'Hide list', exact: true }).click();
      assert.equal(await viewerPage.locator('.sidebar').count(), 0);
      assert.ok((await rectsOf(viewerPage.locator('.detail-pane')))[0].width > widthWithList + 200);
      await assertLayout(viewerPage, `${label} list hidden`);
      await viewerPage.getByRole('button', { name: 'Show list', exact: true }).click();

      // In a short window the stage keeps its minimum height and stays reachable by scrolling.
      await viewerPage.getByRole('tab', { name: /Visual/ }).click();
      await viewerPage.setViewportSize({ width: size.width, height: 480 });
      const short = await viewerPage.evaluate(() => {
        const panel = document.querySelector('.detail-panel');
        panel.scrollTop = panel.scrollHeight;
        const stage = document.querySelector('.stage-area').getBoundingClientRect();
        return {
          stageHeight: stage.height,
          stageBottom: stage.bottom,
          innerHeight: window.innerHeight,
          documentHeight: document.documentElement.scrollHeight,
        };
      });
      assert.ok(short.stageHeight >= 220, `${label} short: stage is ${short.stageHeight}px tall`);
      assert.ok(
        short.stageBottom <= short.innerHeight + 0.5,
        `${label} short: stage bottom ${short.stageBottom} is not reachable`,
      );
      assert.equal(short.documentHeight, short.innerHeight, `${label} short: document grew`);
      await assertLayout(viewerPage, `${label} short`);
      await viewerPage.setViewportSize(size);

      // Dark theme must not introduce layout or console problems.
      await viewerPage.emulateMedia({ colorScheme: 'dark' });
      assert.equal(
        await viewerPage.evaluate(() => getComputedStyle(document.body).backgroundColor),
        'rgb(13, 17, 23)',
        `${label}: dark theme did not apply`,
      );
      await assertLayout(viewerPage, `${label} dark`);

      assert.deepEqual(problems, [], `${label}: console problems`);
      assert.deepEqual(requests, [], `${label}: network requests`);
      await context.close();
    };
    await Promise.all(WINDOW_SIZES.map(checkWindow));

    if (scenario.name === 'many-regressions') {
      const narrow = await browser.newPage({ offline: true });
      await narrow.goto(pathToFileURL(path.join(outDir, 'report.html')).href);
      await checkNarrowTabs(narrow);
      await checkTextSpacing(narrow);
      await narrow.close();
      const listener = await browser.newPage({ offline: true, viewport: WINDOW_SIZES[0] });
      await listener.goto(pathToFileURL(path.join(outDir, 'report.html')).href);
      await checkAnnouncements(listener);
      await listener.close();
      const contrast = await browser.newPage({ offline: true, viewport: WINDOW_SIZES[0] });
      await contrast.goto(pathToFileURL(path.join(outDir, 'report.html')).href);
      await checkForcedColors(contrast);
      await contrast.close();
    }

    // Touch input on a phone-sized screen: taps reach the controls, a horizontal drag moves the
    // slider, and the page itself does not scroll sideways.
    if (scenario.name === 'normal') {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      });
      const touchPage = await context.newPage();
      await touchPage.goto(pathToFileURL(path.join(outDir, 'report.html')).href);
      await touchPage.waitForSelector('.stage-canvas');
      await touchPage.getByRole('button', { name: 'Slider', exact: true }).tap();
      const before = await touchPage.locator('.slider-divider').getAttribute('aria-valuenow');
      await touchPage.locator('.slider-stage').scrollIntoViewIfNeeded();
      const box = await touchPage.locator('.slider-stage').boundingBox();
      assert.ok(box.y >= 0 && box.y + 40 < 844, `touch: stage is off screen at y=${box.y}`);
      const session = await context.newCDPSession(touchPage);
      const y = box.y + 30;
      const touch = (type, x) =>
        session.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
        });
      await touch('touchStart', box.x + box.width * 0.5);
      await touch('touchMove', box.x + box.width * 0.3);
      // The finger rests before it leaves the screen. Chromium on Linux takes a drag that ends in
      // motion as a fling, and a tap right after it only stops the fling.
      for (let rest = 0; rest < 8; rest += 1) {
        await touch('touchMove', box.x + box.width * 0.2 + (rest % 2));
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await touch('touchEnd', 0);
      const after = await touchPage.locator('.slider-divider').getAttribute('aria-valuenow');
      assert.notEqual(after, before, 'touch: dragging did not move the slider');
      assert.ok(Number(after) < 35, `touch: slider is at ${after}% after a drag to 20%`);
      await touchPage.locator('.route-item').nth(1).tap();
      await expectText(touchPage.locator('.check-position'), /^2 \/ 4$/);
      assert.equal(
        await touchPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        true,
        'touch: the viewer scrolls sideways at 390px',
      );
      await context.close();
    }
  };

  const checkStatus = async () => {
    // Both builds are equal, so the comparison passes and only the HTTP status is wrong.
    const planPath = path.join(tempDir, 'status-plan.json');
    const plan = { base: base.url, head: base.url, route: '/normal' };
    const roles = [
      { name: 'expected', expectedStatus: 200 },
      { name: 'mismatch', expectedStatus: 403 },
    ];
    writeFileSync(planPath, JSON.stringify({ ...plan, roles }));
    const outDir = path.join(tempDir, 'status');
    const run = await runCli(['scenario', planPath, '--out', outDir]);
    assert.equal(run.code, 1, run.output);
    for (const [role, badges] of [
      ['expected', ['PASS', 'PASS', 'PASS']],
      [
        'mismatch',
        ['FAIL', '1 status mismatch', 'FAIL', 'FAIL', 'Base HTTP 200, head HTTP 200, expected 403'],
      ],
    ]) {
      for (const size of WINDOW_SIZES) {
        const context = await browser.newContext({ viewport: size });
        await context.setOffline(true);
        const page = await context.newPage();
        await page.goto(pathToFileURL(path.join(outDir, role, 'report.html')).href);
        await page.waitForSelector('.stage-canvas');
        const label = `status ${role}@${size.width}`;
        assert.deepEqual(await page.locator('.status-badge').allTextContents(), badges, label);
        assert.equal(await page.locator('.notice--success').count(), role === 'expected' ? 1 : 0);
        await assertLayout(page, label);
        await context.close();
      }
    }
  };

  const parts = scenarios
    .filter(({ name }) => !large || name === 'many-regressions')
    .map((scenario) => t.test(scenario.name, () => checkScenario(scenario)));
  if (!large) parts.push(t.test('expected HTTP status', checkStatus));
  await Promise.all(parts);
});

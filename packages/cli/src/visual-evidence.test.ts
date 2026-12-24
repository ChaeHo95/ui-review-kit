import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync as readFileSyncBuffer,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  compareScreenshots,
  computeSummary,
  type InspectReport,
  type ReviewReport,
} from '@ui-review-kit/core';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatInspectTerminalSummary, formatTerminalSummary } from './index.js';
import { buildAgentJsonSummary, buildInspectJsonSummary } from './json-output.js';
import { createMcpServer } from './mcp-server.js';
import { VIEWER_PLACEHOLDER } from './render-html.js';
import { renderMarkdownSummary } from './render-markdown.js';
import { findSizeChangeRects } from './visual-overlay.js';
import { writeInspectImages, writeReportImages } from './write-images.js';

type Rgb = [number, number, number];
const WHITE: Rgb = [255, 255, 255];
const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'urk-evidence-test-'));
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

function paintPng(width: number, height: number, paint: (x: number, y: number) => Rgb): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const [r, g, b] = paint(x, y);
      png.data[offset] = r;
      png.data[offset + 1] = g;
      png.data[offset + 2] = b;
      png.data[offset + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

function makeResult(route: string, base: Buffer, head: Buffer): ReviewReport['results'][number] {
  return {
    route,
    viewport: 'desktop',
    baseUrl: `http://127.0.0.1:4173${route}`,
    headUrl: `http://127.0.0.1:4174${route}`,
    screenshots: compareScreenshots(base, head),
    newLayoutIssues: [],
    existingLayoutIssues: [],
    newConsoleIssues: [],
    existingConsoleIssues: [],
    networkDiff: { added: [], removed: [], statusChanged: [], responseKeysChanged: [] },
  };
}

function makeReport(results: ReviewReport['results']): ReviewReport {
  return {
    schemaVersion: '0.1',
    createdAt: '2026-01-01T00:00:00.000Z',
    baseUrl: 'http://127.0.0.1:4173',
    headUrl: 'http://127.0.0.1:4174',
    routes: results.map((result) => result.route),
    viewports: [{ name: 'desktop', width: 1440, height: 900 }],
    summary: computeSummary(results),
    results,
  };
}

// 300x400 base, 300x440 head: a 20x10 dark block changes at (200, 300) and 40 rows are appended.
function makeRegressionReport(): ReviewReport {
  const base = paintPng(300, 400, () => WHITE);
  const head = paintPng(300, 440, (x, y) =>
    x >= 200 && x < 220 && y >= 300 && y < 310 ? [17, 24, 39] : WHITE,
  );
  return makeReport([makeResult('/pricing', base, head)]);
}

describe('visual evidence outputs', () => {
  it('removes only the PNGs its own earlier run wrote and keeps every other file', () => {
    const outDir = createTempDir();
    const white = paintPng(8, 8, () => WHITE);
    const imagesDir = path.join(outDir, 'images');
    mkdirSync(imagesDir, { recursive: true });
    // The out directory can be a folder such as "public" that already holds the user's images.
    const userFiles = [
      'hero-head.png',
      'logo-base.png',
      'notes.txt',
      'shots-diff.png',
      'team-inspect.png',
    ];
    for (const name of userFiles) {
      writeFileSync(path.join(imagesDir, name), white);
    }
    const inspectReport = (route: string): InspectReport => ({
      schemaVersion: '0.1',
      createdAt: '2026-01-01T00:00:00.000Z',
      url: 'http://127.0.0.1:4173',
      routes: [route],
      viewports: [{ name: 'desktop', width: 1440, height: 900 }],
      summary: {
        totalChecks: 1,
        layoutIssues: 0,
        consoleErrors: 0,
        networkErrors: 0,
        status: 'pass',
      },
      results: [
        {
          route,
          viewport: 'desktop',
          url: `http://127.0.0.1:4173${route}`,
          screenshot: white,
          layoutIssues: [],
          consoleIssues: [],
          failedRequests: [],
          status: 'pass',
        },
      ],
    });

    writeReportImages(
      makeReport([makeResult('/', white, white), makeResult('/old', white, white)]),
      outDir,
    );
    writeInspectImages(inspectReport('/old'), outDir);
    expect(existsSync(path.join(imagesDir, 'old-desktop-diff.png'))).toBe(true);
    expect(existsSync(path.join(imagesDir, 'old-desktop-inspect.png'))).toBe(true);

    writeReportImages(makeReport([makeResult('/', white, white)]), outDir);
    writeInspectImages(inspectReport('/next'), outDir);
    expect(readdirSync(imagesDir).sort()).toEqual(
      [
        ...userFiles,
        'compare.json',
        'inspect.json',
        'next-desktop-inspect.png',
        'root-desktop-base.png',
        'root-desktop-diff.png',
        'root-desktop-head.png',
      ].sort(),
    );

    // A broken or hostile index removes nothing.
    writeFileSync(path.join(imagesDir, 'compare.json'), '{"a":"../../escape","b":7}');
    writeReportImages(makeReport([makeResult('/other', white, white)]), outDir);
    expect(existsSync(path.join(imagesDir, 'root-desktop-base.png'))).toBe(true);
    expect(existsSync(path.join(imagesDir, 'logo-base.png'))).toBe(true);
  });

  it('saves the original screenshots and reports matching dimensions, canvas, and regions', () => {
    const outDir = createTempDir();
    const report = makeRegressionReport();
    report.results[0]!.captureWarnings = ['Inner scroll container "div#app" holds 4000px.'];
    const imagePaths = writeReportImages(report, outDir);
    const summary = buildAgentJsonSummary(report, 'report.json', 'report.html', 0, imagePaths);
    const check = summary.checks[0]!;

    expect(JSON.stringify(summary)).not.toContain('data:image/png;base64');
    expect(check.status).toBe('warn');
    expect(check.captureWarnings).toEqual(['Inner scroll container "div#app" holds 4000px.']);
    expect(check.visual).toMatchObject({
      changed: true,
      diffPixels: 200 + 300 * 40,
      overlapDiffPixels: 200,
      paddingDiffPixels: 300 * 40,
      baseDimensions: { width: 300, height: 400 },
      headDimensions: { width: 300, height: 440 },
      canvas: { width: 300, height: 440 },
      regions: [{ x: 200, y: 300, width: 20, height: 10, pixels: 200 }],
      regionCount: 1,
      maxRegionPixels: 200,
    });
    expect(check.visual.verticalShift).toBeUndefined();

    const readSize = (file: string) => {
      const png = PNG.sync.read(readFileSyncBuffer(file));
      return [png.width, png.height];
    };
    expect(readSize(check.visual.images.base)).toEqual([300, 400]);
    expect(readSize(check.visual.images.head)).toEqual([300, 440]);
    expect(readSize(check.visual.images.diff)).toEqual([300, 440]);
  });

  it('uses the precomputed visual flag for small dense regressions and falls back for old reports', () => {
    const base = paintPng(1440, 2000, () => WHITE);
    const head = paintPng(1440, 2000, (x, y) =>
      x >= 100 && x < 120 && y >= 1000 && y < 1010 ? [220, 38, 38] : WHITE,
    );
    const report = makeReport([makeResult('/', base, head)]);
    expect(report.results[0]!.screenshots.diffRatio).toBeLessThan(0.001);
    expect(report.summary).toMatchObject({ visualChanges: 1, status: 'warn' });

    const summary = buildAgentJsonSummary(report, 'report.json', 'report.html', 0, []);
    expect(summary.checks[0]!.visual.changed).toBe(true);
    expect(summary.checks[0]!.status).toBe('warn');
    expect(renderMarkdownSummary(report)).toContain('WARN');

    // Reports written before the flag existed keep the ratio-only rule.
    const legacy = structuredClone(report);
    delete legacy.results[0]!.screenshots.changed;
    delete legacy.results[0]!.screenshots.regions;
    const legacySummary = buildAgentJsonSummary(legacy, 'report.json', 'report.html', 0, []);
    expect(legacySummary.checks[0]!.visual.changed).toBe(false);
    expect(legacySummary.checks[0]!.visual.regions).toEqual([]);
    expect(computeSummary(legacy.results).visualChanges).toBe(0);
  });

  it('serves a composed overlay and 1:1 region crops through get_visual_diff', async () => {
    const dir = createTempDir();
    writeReportImages(makeRegressionReport(), path.join(dir, 'out'));

    const server = createMcpServer({ cwd: dir });
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const call = async (args: Record<string, unknown>) => {
      const result = await client.callTool({
        name: 'get_visual_diff',
        arguments: { route: '/pricing', viewport: 'desktop', out: 'out', ...args },
      });
      const blocks = result.content as Array<{ type: string; data?: string; text?: string }>;
      return {
        isError: result.isError === true,
        text: blocks.find((block) => block.type === 'text')?.text ?? '',
        png: blocks[0]?.data ? PNG.sync.read(Buffer.from(blocks[0].data, 'base64')) : undefined,
      };
    };
    const pixel = (png: PNG, x: number, y: number) => {
      const offset = (y * png.width + x) * 4;
      return [...png.data.subarray(offset, offset + 4)];
    };

    try {
      const overlay = await call({ kind: 'overlay' });
      expect(overlay.isError).toBe(false);
      const overlayMeta = JSON.parse(overlay.text) as Record<string, unknown>;
      expect(overlayMeta).toMatchObject({
        kind: 'overlay',
        width: 300,
        height: 440,
        regions: [{ x: 200, y: 300, width: 20, height: 10, pixels: 200 }],
      });
      expect(overlayMeta.path).toBeUndefined();
      expect(overlayMeta.composedFrom).toHaveLength(2);
      expect(overlayMeta.legend).toEqual({
        changedPixels: 'rgb(236, 72, 153)',
        sizeChange: 'rgb(245, 158, 11)',
        regionOutline: 'rgb(37, 99, 235)',
      });
      expect(overlay.text).not.toContain('base64');
      // Changed pixel is solid magenta, an unchanged white pixel stays white and opaque,
      // the appended rows carry the padding tint, and the region outline is blue.
      expect(pixel(overlay.png!, 205, 305)).toEqual([236, 72, 153, 255]);
      expect(pixel(overlay.png!, 10, 10)).toEqual([255, 255, 255, 255]);
      expect(pixel(overlay.png!, 10, 420)).toEqual([251, 218, 163, 255]);
      expect(pixel(overlay.png!, 196, 296)).toEqual([37, 99, 235, 255]);

      const diff = await call({ kind: 'diff' });
      expect(JSON.parse(diff.text)).toMatchObject({ kind: 'diff', regions: [{ pixels: 200 }] });
      expect(pixel(diff.png!, 10, 10)[3]).toBe(0);

      const crop = await call({ kind: 'head', region: 0 });
      expect(JSON.parse(crop.text)).toMatchObject({
        kind: 'head',
        crop: { x: 152, y: 252, width: 116, height: 106 },
        width: 116,
        height: 106,
      });
      expect(pixel(crop.png!, 48, 48)).toEqual([17, 24, 39, 255]);
      expect(pixel(crop.png!, 47, 47)).toEqual([255, 255, 255, 255]);

      const overlayCrop = await call({ kind: 'overlay', region: 0 });
      expect(pixel(overlayCrop.png!, 48, 48)).toEqual([236, 72, 153, 255]);

      const missing = await call({ kind: 'head', region: 3 });
      expect(missing.isError).toBe(true);
      expect(missing.text).toContain('has 1 changed region(s)');

      // "size" crops to the rows that only the taller head screenshot has.
      const sizeCrop = await call({ kind: 'overlay', region: 'size' });
      expect(JSON.parse(sizeCrop.text)).toMatchObject({
        crop: { x: 0, y: 352, width: 300, height: 88 },
        sizeChange: [{ x: 0, y: 400, width: 300, height: 40 }],
      });
      expect(pixel(sizeCrop.png!, 10, 68)).toEqual([251, 218, 163, 255]);
      // The shorter base screenshot ends where the size change starts.
      const baseEdge = await call({ kind: 'base', region: 'size' });
      expect(JSON.parse(baseEdge.text)).toMatchObject({
        crop: { x: 0, y: 352, width: 300, height: 48 },
      });
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('reports capture warnings in the terminal, markdown, and JSON summaries only when present', () => {
    const png = paintPng(40, 40, () => WHITE);
    const clean = makeReport([makeResult('/', png, png)]);
    expect(formatTerminalSummary(clean, 'report.json', 'report.html')).not.toContain(
      'Capture warnings',
    );
    expect(renderMarkdownSummary(clean)).not.toContain('Capture warnings');
    expect(
      buildAgentJsonSummary(clean, 'report.json', 'report.html', 0, []).checks[0],
    ).not.toHaveProperty('captureWarnings');

    // Masked pixels are reported only when a mask excluded something.
    const cleanVisual = buildAgentJsonSummary(clean, 'report.json', 'report.html', 0, []).checks[0]!
      .visual;
    expect(cleanVisual).not.toHaveProperty('ignoredPixels');
    const masked = makeReport([makeResult('/', png, png)]);
    masked.results[0]!.screenshots = compareScreenshots(png, png, {
      ignoreRects: [{ x: 0, y: 0, width: 10, height: 5 }],
    });
    expect(
      buildAgentJsonSummary(masked, 'report.json', 'report.html', 0, []).checks[0]!.visual
        .ignoredPixels,
    ).toBe(50);

    const warning = 'Inner scroll container "div#app" holds 4000px of content.';
    const report = makeReport([{ ...makeResult('/app', png, png), captureWarnings: [warning] }]);
    expect(formatTerminalSummary(report, 'report.json', 'report.html')).toContain(
      `Capture warnings:\n  /app [desktop] ${warning}`,
    );
    expect(renderMarkdownSummary(report)).toContain(
      `### Capture warnings\n\n- \`/app\` (\`desktop\`): ${warning}`,
    );
    expect(
      buildAgentJsonSummary(report, 'report.json', 'report.html', 0, []).checks[0]!.captureWarnings,
    ).toEqual([warning]);

    const inspect = formatInspectTerminalSummary(
      {
        schemaVersion: '0.1',
        createdAt: '2026-01-01T00:00:00.000Z',
        url: 'http://127.0.0.1:4173',
        routes: ['/app'],
        viewports: [{ name: 'desktop', width: 1440, height: 900 }],
        results: [
          {
            route: '/app',
            viewport: 'desktop',
            url: 'http://127.0.0.1:4173/app',
            status: 'pass',
            screenshot: png,
            layoutIssues: [],
            consoleIssues: [],
            failedRequests: [],
            captureWarnings: [warning],
          },
        ],
        summary: {
          totalChecks: 1,
          layoutIssues: 0,
          consoleErrors: 0,
          networkErrors: 0,
          status: 'pass',
        },
      },
      ['images/app-desktop-inspect.png'],
    );
    expect(inspect).toContain(`Capture warnings:\n  /app [desktop] ${warning}`);
  });

  it('keeps the new images when a route changes only by letter case between runs', () => {
    const out = createTempDir();
    const png = paintPng(20, 20, () => WHITE);
    writeReportImages(makeReport([makeResult('/Pricing', png, png)]), out);
    const [paths] = writeReportImages(makeReport([makeResult('/pricing', png, png)]), out);

    // On a case-insensitive file system both runs resolve to the same files.
    for (const file of [paths!.base, paths!.head, paths!.diff]) {
      expect(existsSync(file)).toBe(true);
    }
    const pngs = readdirSync(path.join(out, 'images')).filter((name) => name.endsWith('.png'));
    expect(pngs.sort()).toEqual([
      'pricing-desktop-base.png',
      'pricing-desktop-diff.png',
      'pricing-desktop-head.png',
    ]);

    const [first] = writeInspectImages(
      {
        schemaVersion: '0.1',
        createdAt: '2026-01-01T00:00:00.000Z',
        url: 'http://127.0.0.1:4173',
        routes: ['/Docs'],
        viewports: [{ name: 'desktop', width: 1440, height: 900 }],
        results: [
          {
            route: '/Docs',
            viewport: 'desktop',
            url: 'http://127.0.0.1:4173/Docs',
            status: 'pass',
            screenshot: png,
            layoutIssues: [],
            consoleIssues: [],
            failedRequests: [],
          },
        ],
        summary: {
          totalChecks: 1,
          layoutIssues: 0,
          consoleErrors: 0,
          networkErrors: 0,
          status: 'pass',
        },
      },
      out,
    );
    expect(existsSync(first!)).toBe(true);
  });

  it('explains the result and the next steps in every output, in the same words', () => {
    const white = paintPng(300, 400, () => WHITE);
    const changed = paintPng(300, 400, (x, y) =>
      x >= 200 && x < 220 && y >= 300 && y < 310 ? [17, 24, 39] : WHITE,
    );
    const failing = makeResult('/pricing', white, changed);
    failing.newLayoutIssues = [
      { type: 'broken-image', selector: 'img.badge', detail: 'Broken image: /badge.png' },
    ];
    const report = makeReport([makeResult('/', white, white), failing]);
    const sentence =
      '1 region changed: 200 px at x=200, y=300, 20x10. Main color change: #ffffff to #111827 (200 px). 200 pixels differ (0.17%).';

    const json = buildAgentJsonSummary(report, 'report.json', 'report.html', 1, [
      { base: 'a', head: 'b', diff: 'c' },
      { base: 'd', head: 'e', diff: 'f' },
    ]);
    expect(json.checks[1]?.visual).toMatchObject({
      changeReasons: ['ratio', 'region'],
      summary: sentence,
    });
    expect(json.checks[0]?.visual).toMatchObject({
      changeReasons: [],
      summary: 'No pixel differences.',
    });
    expect(json.checks[1]?.visual.colorChanges).toEqual([
      { base: '#ffffff', head: '#111827', pixels: 200 },
    ]);
    expect(json.checks[0]?.visual.colorChanges).toBeUndefined();
    expect(json.nextSteps).toEqual([
      'Fix the failing check first: /pricing [desktop]. Each check lists its cause under layout, console and network.regressions.',
      'Review /pricing [desktop] via visual.summary and visual.images.diff or get_visual_diff (kind "overlay"). Use a visual.regions index for region.',
      'After the fix, rerun the same check in a fresh output directory. Exit code 0 means the policy passed.',
    ]);

    const clean = makeReport([makeResult('/', white, white)]);
    expect(
      buildAgentJsonSummary(clean, 'report.json', 'report.html', 0, [
        { base: 'a', head: 'b', diff: 'c' },
      ]).nextSteps,
    ).toEqual(['No action needed: no check has a regression or a visual change.']);

    // With --fail-on visual a visual change alone exits 1, and there may be nothing to fix.
    const visualOnly = makeReport([makeResult('/pricing', white, changed)]);
    expect(
      buildAgentJsonSummary(visualOnly, 'report.json', 'report.html', 1, [
        { base: 'a', head: 'b', diff: 'c' },
      ]).nextSteps[1],
    ).toBe(
      'Visual policy failed (exit 1). After a fix, rerun in a fresh output directory. Ask a person to approve intended changes.',
    );

    const terminal = formatTerminalSummary(report, 'report.json', 'report.html');
    expect(terminal).toContain(`    ${sentence}`);
    expect(terminal).not.toContain('No pixel differences.');
    const markdown = renderMarkdownSummary(report);
    expect(markdown).toContain(`### Visual changes\n\n- \`/pricing\` (\`desktop\`): ${sentence}`);
    expect(renderMarkdownSummary(clean)).not.toContain('### Visual changes');
  });
});

it('suggests only available crops for size changes, mixed checks and legacy reports', () => {
  const base = paintPng(40, 40, () => WHITE);
  const tall = paintPng(40, 60, () => WHITE);
  const dark = paintPng(40, 40, () => [0, 0, 0]);
  const size = makeResult('/taller', base, tall);
  const color = makeResult('/color', base, dark);
  const hint = (...items: ReturnType<typeof makeResult>[]) =>
    buildAgentJsonSummary(makeReport(items), 'report.json', 'report.html', 1, []).nextSteps.join(
      ' ',
    );
  expect(hint(size)).toContain('region "size"');
  expect(hint(size)).not.toContain('visual.regions');
  expect(hint(size, color)).toContain('region "size"');
  expect(hint(size, color)).toContain('visual.regions');
  expect(hint(color)).not.toContain('region "size"');
  delete color.screenshots.regions;
  expect(hint(color)).not.toContain('visual.regions');
});

it('excludes the empty corner and crops the largest real strip first', () => {
  const wide = { width: 400, height: 100 },
    tall = { width: 100, height: 200 };
  for (const [base, head] of [
    [wide, tall],
    [tall, wide],
  ]) {
    expect(findSizeChangeRects(base, head)).toEqual([
      { x: 100, y: 0, width: 300, height: 100 },
      { x: 0, y: 100, width: 100, height: 100 },
    ]);
  }
  expect(findSizeChangeRects(tall, { width: 400, height: 300 })).toEqual([
    { x: 100, y: 0, width: 300, height: 200 },
    { x: 0, y: 200, width: 400, height: 100 },
  ]);
});

it('prioritizes coverage over a regression on a different screen', () => {
  const png = paintPng(40, 40, () => WHITE);
  const result = makeResult('/account', png, png);
  result.newLayoutIssues = [
    { type: 'broken-image', selector: 'img', detail: 'Broken image: /logo.png' },
  ];
  const report = makeReport([
    { ...result, captureWarnings: ['Head only: The hash route changed.'] },
  ]);
  const json = buildAgentJsonSummary(report, 'r.json', 'r.html', 1, []);
  expect(json.nextSteps[0]).toContain('captureWarnings');
  expect(json.nextSteps[0]).toContain('/account [desktop]');
  expect(json.nextSteps[1]).toContain('layout');
  expect(json.nextSteps[1]).not.toContain('first');
  expect(json.ok).toBe(false);
});

it('names the check when coverage is incomplete without claiming a visual change', () => {
  const png = paintPng(40, 40, () => WHITE);
  const report = makeReport([
    { ...makeResult('/late', png, png), captureWarnings: ['Second capture unavailable.'] },
  ]);
  const json = buildAgentJsonSummary(report, 'report.json', 'report.html', 0, []);
  expect(json.nextSteps.join(' ')).toContain('/late [desktop]');
  expect(json.nextSteps.join(' ')).not.toContain('Visual changes still');
});

it('says that a report with very large screenshots needs its images folder', () => {
  const white = paintPng(8, 8, () => WHITE);
  const report = makeReport([makeResult('/', white, white)]);
  const paths = [{ base: 'base.png', head: 'head.png', diff: 'diff.png' }];
  const messages = () => [
    formatTerminalSummary(report, 'report.json', 'report.html'),
    buildAgentJsonSummary(report, 'report.json', 'report.html', 0, paths).nextSteps.join(' '),
  ];
  for (const text of messages()) expect(text).not.toContain('images/');
  report.results[0]!.screenshots.baseDataUrl = 'x'.repeat(400_000_001);
  for (const text of messages()) expect(text).toContain('images/');
});

it('explains a finding in the same way in every output', () => {
  const white = paintPng(8, 8, () => WHITE);
  const check = makeResult('/', white, white);
  const issue = { source: 'console' as const, message: 'text', fingerprint: 'console:text' };
  check.newConsoleIssues = [
    { ...issue, level: 'warning' },
    { ...issue, level: 'error' },
  ];
  // Content of a fixed dialog does not widen the page, so the two widths are equal.
  const detail = 'Dialog content left edge (-80px) is outside the viewport width (375px)';
  check.newLayoutIssues = [{ type: 'horizontal-overflow', selector: 'dialog', detail }];
  const report = makeReport([check]);
  expect(formatTerminalSummary(report, 'report.json', 'report.html')).toContain('console=1 ');
  const paths = [{ base: 'base.png', head: 'head.png', diff: 'diff.png' }];
  const summary = buildAgentJsonSummary(report, 'report.json', 'report.html', 1, paths);
  expect(summary.checks[0]?.layout.horizontalOverflow).toMatchObject({
    offendingSelectors: ['dialog'],
    details: [detail],
  });
});

it('asks for a fix when only the HTTP status is unexpected', () => {
  const white = paintPng(8, 8, () => WHITE);
  const paths = [{ base: 'base.png', head: 'head.png', diff: 'diff.png' }];
  const steps = (status: Partial<ReviewReport['results'][number]>) =>
    buildAgentJsonSummary(
      makeReport([{ ...makeResult('/admin', white, white), ...status }]),
      'report.json',
      'report.html',
      0,
      paths,
    ).nextSteps.join(' ');
  expect(steps({ documentStatus: { expected: 403, base: 403, head: 403 } })).toBe(steps({}));
  const wrong = steps({ documentStatus: { expected: 403, base: 403, head: 200 } });
  expect(wrong).toContain('HTTP status of /admin [desktop]');
  expect(wrong).toContain('rerun');
  expect(wrong).not.toMatch(/passed its policy|No action needed/);
});

it('names the color scheme that the pages were captured in', () => {
  const white = paintPng(8, 8, () => WHITE);
  const paths = [{ base: 'base.png', head: 'head.png', diff: 'diff.png' }];
  const inspection: InspectReport = {
    schemaVersion: '0.1',
    createdAt: '2026-01-01T00:00:00.000Z',
    url: 'http://127.0.0.1:4173',
    routes: [],
    viewports: [],
    summary: {
      totalChecks: 0,
      layoutIssues: 0,
      consoleErrors: 0,
      networkErrors: 0,
      status: 'pass',
    },
    results: [],
  };
  const outputs = (scheme: Pick<ReviewReport, 'colorScheme'>) => {
    const report = { ...makeReport([makeResult('/', white, white)]), ...scheme };
    return {
      json: [
        buildAgentJsonSummary(report, 'report.json', 'report.html', 0, paths).colorScheme,
        buildInspectJsonSummary({ ...inspection, ...scheme }, 0, []).colorScheme,
      ],
      text: [
        formatTerminalSummary(report, 'report.json', 'report.html'),
        formatInspectTerminalSummary({ ...inspection, ...scheme }, []),
        renderMarkdownSummary(report),
      ].map((text) => text.includes('Color scheme: dark')),
    };
  };
  const nowhere = [false, false, false];
  expect(outputs({ colorScheme: 'dark' })).toEqual({
    json: ['dark', 'dark'],
    text: [true, true, true],
  });
  // Light is the default, so the text outputs leave it out.
  expect(outputs({ colorScheme: 'light' })).toEqual({ json: ['light', 'light'], text: nowhere });
  expect(outputs({})).toEqual({ json: [undefined, undefined], text: nowhere });
});

it('deletes what a killed run left behind, unless it holds the only copy of a result', () => {
  const outDir = createTempDir();
  const images = path.join(outDir, 'images');
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
  const leave = (name: string, file: string, time: Date) => {
    mkdirSync(path.join(images, name), { recursive: true });
    writeFileSync(path.join(images, name, file), 'x');
    utimesSync(path.join(images, name), time, time);
  };
  leave('.review-killed', 'new-0', twoHoursAgo);
  leave('.review-active', 'new-0', new Date());
  leave('.review-backup', 'old-0', twoHoursAgo);
  leave('.review-by-hand', 'new-0', twoHoursAgo);
  const white = paintPng(4, 4, () => WHITE);
  writeReportImages(makeReport([makeResult('/', white, white)]), outDir);
  expect(readdirSync(images).filter((name) => name.startsWith('.'))).toEqual([
    '.review-active',
    '.review-backup',
    '.review-by-hand',
  ]);
});

it.skipIf(process.platform === 'win32')(
  'saves the whole comparison when a signal arrives in the middle',
  async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    try {
      const outDir = createTempDir();
      const white = paintPng(4, 4, () => WHITE);
      const result = makeResult('/', white, white);
      const { headDataUrl } = result.screenshots;
      Object.defineProperty(result.screenshots, 'headDataUrl', {
        enumerable: true,
        get() {
          process.kill(process.pid, 'SIGTERM');
          return headDataUrl;
        },
      });
      writeReportImages(makeReport([result]), outDir, { templateHtml: VIEWER_PLACEHOLDER });
      expect(readdirSync(outDir)).toEqual(['images', 'report.html', 'report.json']);
      expect(readdirSync(path.join(outDir, 'images'))).toHaveLength(4);
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(143));
    } finally {
      exit.mockRestore();
    }
  },
);

it('keeps the last comparison when a later PNG cannot be saved', () => {
  const dir = createTempDir();
  const a = paintPng(8, 8, () => WHITE);
  const b = paintPng(8, 8, () => [1, 2, 3]);
  const previous = writeReportImages(
    makeReport([makeResult('/old', a, a), makeResult('/', a, a)]),
    dir,
  );
  const broken = makeResult('/', b, b);
  broken.screenshots.diffDataUrl = 'bad';
  expect(() => writeReportImages(makeReport([broken]), dir)).toThrow(/PNG/);
  for (const item of previous) expect(readFileSyncBuffer(item.base)).toEqual(a);
});

it('restores previous images and JSON if the HTML destination is blocked', () => {
  const dir = createTempDir();
  const a = paintPng(8, 8, () => WHITE);
  const b = paintPng(8, 8, () => [1, 2, 3]);
  const [old] = writeReportImages(makeReport([makeResult('/', a, a)]), dir);
  writeFileSync(path.join(dir, 'report.json'), 'previous');
  mkdirSync(path.join(dir, 'report.html'));
  const page = { templateHtml: VIEWER_PLACEHOLDER };
  expect(() => writeReportImages(makeReport([makeResult('/', b, b)]), dir, page)).toThrow(
    /regular output/,
  );
  expect(readFileSyncBuffer(path.join(dir, 'report.json'), 'utf8')).toBe('previous');
  expect(readFileSyncBuffer(old.base)).toEqual(a);
  expect(readdirSync(path.join(dir, 'images')).length).toBe(4);
});

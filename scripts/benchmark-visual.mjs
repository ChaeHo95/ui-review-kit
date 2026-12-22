import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { compareScreenshots } from '../packages/core/dist/index.js';

const { PNG } = createRequire(new URL('../packages/core/package.json', import.meta.url))('pngjs');
const cases = [
  [390, 844, 10, 0],
  [1440, 900, 0, 40],
  [1440, 3000, 0, 0],
  [1440, 3000, 0, 40],
  [1440, 3000, 10, 40],
  [1440, 3000, 100, 40],
  [1440, 3000, 500, 40],
  [1440, 10000, 500, 0],
  [1440, 10000, 500, 40],
];

function measure([width, height, masks, changedRows]) {
  const png = new PNG({ width, height });
  png.data.fill(255);
  const base = PNG.sync.write(png);
  png.data.fill(0, 0, changedRows * width * 4);
  const head = changedRows ? PNG.sync.write(png) : Buffer.from(base);
  const ignoreRects = Array.from({ length: masks }, (_, i) => ({
    x: (i % 25) * 12,
    y: Math.floor(i / 25) * 10,
    width: 8,
    height: 8,
  }));
  const samples = [];
  // The fixture uses disjoint rectangles, so the covered areas add up directly.
  const excluded = ignoreRects.reduce(
    (sum, rect) => sum + rect.width * Math.max(0, Math.min(rect.height, changedRows - rect.y)),
    0,
  );
  const expected = width * changedRows - excluded;
  for (let i = 0; i <= 7; i += 1) {
    const start = performance.now();
    const result = compareScreenshots(base, head, { ignoreRects });
    const elapsed = performance.now() - start;
    assert.equal(result.diffPixels, expected);
    assert.equal(result.ignoredPixels ?? 0, masks * 64);
    assert.equal(result.overlapDiffRatio, expected / (width * height - masks * 64));
    if (i > 0) samples.push(elapsed);
  }
  samples.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      width,
      height,
      masks,
      changedRows,
      medianMs: Number(samples[3].toFixed(2)),
      maxRssKiB: process.resourceUsage().maxRSS,
      diffPixels: expected,
    }),
  );
}

if (process.argv[2] === undefined) {
  for (const index of cases.keys()) {
    const child = spawnSync(process.execPath, [process.argv[1], String(index)], {
      stdio: 'inherit',
    });
    if (child.error) throw child.error;
    if (child.status !== 0) throw new Error('Benchmark case ' + index + ' failed.');
  }
} else {
  measure(cases[Number(process.argv[2])]);
}

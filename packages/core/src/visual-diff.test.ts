import { PNG } from 'pngjs';
import { describe, expect, it, vi } from 'vitest';
import { DIFF_MASK_COLOR, DIFF_PADDING_ALPHA, DIFF_PADDING_COLOR } from './diff-mask.js';
import {
  compareScreenshots,
  describeCaptureDrift,
  detectVerticalShift,
  findDiffRegions,
  padPng,
} from './visual-diff.js';

type Rgb = [number, number, number];

// The default encoder settings take longer than the comparison on large test images.
const FAST_PNG = { filterType: 0, deflateLevel: 1 } as const;

function createPngBuffer(width: number, height: number, paint: (x: number, y: number) => Rgb) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (width * y + x) << 2;
      const [r, g, b] = paint(x, y);
      png.data[idx] = r;
      png.data[idx + 1] = g;
      png.data[idx + 2] = b;
      png.data[idx + 3] = 255;
    }
  }
  return PNG.sync.write(png, FAST_PNG);
}

const WHITE: Rgb = [255, 255, 255];

function createSolidPngBuffer(
  width: number,
  height: number,
  rgba: [number, number, number, number],
): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (width * y + x) << 2;
      png.data[idx] = rgba[0];
      png.data[idx + 1] = rgba[1];
      png.data[idx + 2] = rgba[2];
      png.data[idx + 3] = rgba[3];
    }
  }
  return PNG.sync.write(png, FAST_PNG);
}

function decodeDataUrlPng(dataUrl: string): PNG {
  const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
  return PNG.sync.read(Buffer.from(base64, 'base64'));
}

describe('visual-diff', () => {
  it('compares equal PNG bytes without decoding them', () => {
    // A gamma value in the capture must not reach the mask.
    const source = new PNG({ width: 8, height: 9 });
    source.gamma = 0.45;
    source.data.fill(255);
    const base = PNG.sync.write(source);
    const original = Buffer.from(base);
    const read = vi.spyOn(PNG.sync, 'read');
    try {
      const result = compareScreenshots(base, Buffer.from(base), {
        ignoreRects: [{ x: 2, y: 3, width: 4, height: 2 }],
      });
      expect(read).not.toHaveBeenCalled();
      expect(base.equals(original)).toBe(true);
      expect(result.ignoredPixels).toBe(8);
      expect(result.baseDataUrl).toBe('data:image/png;base64,' + base.toString('base64'));
      expect(result.headDataUrl).toBe(result.baseDataUrl);
      expect(result.changed).toBe(false);
      const mask = decodeDataUrlPng(result.diffDataUrl);
      expect([mask.width, mask.height, mask.gamma]).toEqual([8, 9, 0]);
      expect(mask.data.every((byte) => byte === 0)).toBe(true);
    } finally {
      read.mockRestore();
    }
  });

  it('reports equal pixels the same way for equal and for distinct bytes', () => {
    const base = createSolidPngBuffer(32, 20, [1, 2, 3, 255]);
    const other = PNG.sync.write(PNG.sync.read(base), { deflateLevel: 0, filterType: 0 });
    const options = { ignoreRects: [{ x: 0, y: 0, width: 5, height: 5 }] };
    const { headDataUrl: _head, ...equalBytes } = compareScreenshots(base, base, options);
    const { headDataUrl: _other, ...equalPixels } = compareScreenshots(base, other, options);
    expect(equalPixels).toEqual(equalBytes);
  });

  it('preserves distinct encodings of the same pixels', () => {
    const base = createSolidPngBuffer(32, 32, [1, 2, 3, 255]);
    const head = PNG.sync.write(PNG.sync.read(base), { deflateLevel: 0, filterType: 0 });
    expect(head.equals(base)).toBe(false);
    const result = compareScreenshots(base, head);
    expect(result.diffPixels).toBe(0);
    expect(result.headDataUrl).toBe(`data:image/png;base64,${head.toString('base64')}`);
    expect(result.baseDataUrl).not.toBe(result.headDataUrl);
  });

  it('still rejects matching invalid PNG bytes', () => {
    const bad = Buffer.from('invalid');
    expect(() => compareScreenshots(bad, Buffer.from(bad))).toThrow('Failed to decode base');
  });

  it('keeps the bytes of both screenshots', () => {
    const base = createSolidPngBuffer(8, 8, [1, 2, 3, 255]);
    const head = createSolidPngBuffer(8, 9, [1, 2, 3, 255]);
    const write = vi.spyOn(PNG.sync, 'write');
    try {
      const result = compareScreenshots(base, head);
      expect(write).not.toHaveBeenCalled();
      expect(result.baseDataUrl).toBe('data:image/png;base64,' + base.toString('base64'));
      expect(result.headDataUrl).toBe('data:image/png;base64,' + head.toString('base64'));
    } finally {
      write.mockRestore();
    }
  });

  it('returns zero diffPixels and transparent diff mask for identical PNG buffers', () => {
    const base = createSolidPngBuffer(10, 10, [30, 64, 175, 255]);
    const head = createSolidPngBuffer(10, 10, [30, 64, 175, 255]);

    const result = compareScreenshots(base, head);
    expect(result.width).toBe(10);
    expect(result.height).toBe(10);
    expect(result.baseWidth).toBe(10);
    expect(result.baseHeight).toBe(10);
    expect(result.headWidth).toBe(10);
    expect(result.headHeight).toBe(10);
    expect(result.diffPixels).toBe(0);
    expect(result.diffRatio).toBe(0);
    expect(result.overlapDiffPixels).toBe(0);
    expect(result.overlapDiffRatio).toBe(0);
    expect(result.paddingDiffPixels).toBe(0);
    expect((result.overlapDiffPixels ?? 0) + (result.paddingDiffPixels ?? 0)).toBe(
      result.diffPixels,
    );
    expect(result.baseDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(result.headDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(result.diffDataUrl.startsWith('data:image/png;base64,')).toBe(true);

    const diffPng = decodeDataUrlPng(result.diffDataUrl);
    expect(diffPng.data[3]).toBe(0);
  });

  it('emits a transparent-background magenta mask highlighting only changed pixels', () => {
    const basePng = new PNG({ width: 6, height: 6 });
    const headPng = new PNG({ width: 6, height: 6 });
    for (let y = 0; y < 6; y += 1) {
      for (let x = 0; x < 6; x += 1) {
        const idx = (6 * y + x) << 2;
        basePng.data[idx] = 255;
        basePng.data[idx + 1] = 255;
        basePng.data[idx + 2] = 255;
        basePng.data[idx + 3] = 255;

        const changed = x >= 2 && x <= 3 && y >= 2 && y <= 3;
        headPng.data[idx] = changed ? 20 : 255;
        headPng.data[idx + 1] = changed ? 20 : 255;
        headPng.data[idx + 2] = changed ? 20 : 255;
        headPng.data[idx + 3] = 255;
      }
    }

    const result = compareScreenshots(PNG.sync.write(basePng), PNG.sync.write(headPng));
    expect(result.diffPixels).toBe(4);
    expect(result.overlapDiffPixels).toBe(4);
    expect(result.paddingDiffPixels).toBe(0);
    expect(result.overlapDiffRatio).toBeCloseTo(4 / 36, 6);
    expect((result.overlapDiffPixels ?? 0) + (result.paddingDiffPixels ?? 0)).toBe(
      result.diffPixels,
    );

    const diffPng = decodeDataUrlPng(result.diffDataUrl);
    expect(diffPng.data[3]).toBe(0);

    const changedIdx = (6 * 2 + 2) << 2;
    expect(diffPng.data[changedIdx]).toBe(DIFF_MASK_COLOR[0]);
    expect(diffPng.data[changedIdx + 1]).toBe(DIFF_MASK_COLOR[1]);
    expect(diffPng.data[changedIdx + 2]).toBe(DIFF_MASK_COLOR[2]);
    expect(diffPng.data[changedIdx + 3]).toBe(255);
  });

  it('separates overlap and padding diff for mobile height increase (375x1235 -> 375x1293)', () => {
    const base = createSolidPngBuffer(375, 1235, [241, 245, 249, 255]);
    const head = createSolidPngBuffer(375, 1293, [241, 245, 249, 255]);

    const result = compareScreenshots(base, head);
    expect(result.baseWidth).toBe(375);
    expect(result.baseHeight).toBe(1235);
    expect(result.headWidth).toBe(375);
    expect(result.headHeight).toBe(1293);
    expect(result.width).toBe(375);
    expect(result.height).toBe(1293);
    expect(result.overlapDiffPixels).toBe(0);
    expect(result.overlapDiffRatio).toBe(0);
    expect(result.paddingDiffPixels).toBe(375 * (1293 - 1235));
    expect((result.overlapDiffPixels ?? 0) + (result.paddingDiffPixels ?? 0)).toBe(
      result.diffPixels,
    );
  });

  it('separates overlap and padding diff for horizontal overflow plus height decrease (375x901 -> 532x812)', () => {
    const basePng = new PNG({ width: 375, height: 901 });
    for (let y = 0; y < 901; y += 1) {
      for (let x = 0; x < 375; x += 1) {
        const idx = (375 * y + x) << 2;
        basePng.data[idx] = 255;
        basePng.data[idx + 1] = 255;
        basePng.data[idx + 2] = 255;
        basePng.data[idx + 3] = 255;
      }
    }

    const headPng = new PNG({ width: 532, height: 812 });
    for (let y = 0; y < 812; y += 1) {
      for (let x = 0; x < 532; x += 1) {
        const idx = (532 * y + x) << 2;
        const inChangedBlock = x >= 20 && x < 70 && y >= 20 && y < 70;
        headPng.data[idx] = inChangedBlock ? 15 : 255;
        headPng.data[idx + 1] = inChangedBlock ? 23 : 255;
        headPng.data[idx + 2] = inChangedBlock ? 42 : 255;
        headPng.data[idx + 3] = 255;
      }
    }

    const result = compareScreenshots(PNG.sync.write(basePng), PNG.sync.write(headPng));
    expect(result.baseWidth).toBe(375);
    expect(result.baseHeight).toBe(901);
    expect(result.headWidth).toBe(532);
    expect(result.headHeight).toBe(812);
    expect(result.width).toBe(532);
    expect(result.height).toBe(901);
    expect(result.overlapDiffPixels).toBe(50 * 50);
    expect(result.overlapDiffRatio).toBeCloseTo((50 * 50) / (375 * 812), 6);
    expect(result.paddingDiffPixels).toBeGreaterThan(0);
    expect((result.overlapDiffPixels ?? 0) + (result.paddingDiffPixels ?? 0)).toBe(
      result.diffPixels,
    );
  });

  it('counts the single shared pixel separately for perpendicular strips', () => {
    const base = createSolidPngBuffer(1, 256, [0, 0, 0, 255]);
    const head = createSolidPngBuffer(256, 1, [0, 0, 0, 255]);
    const result = compareScreenshots(base, head);
    expect(result.overlapDiffPixels).toBe(0);
    expect(result.paddingDiffPixels).toBe(510);
    expect(result.diffPixels).toBe(510);
  });

  it('pads mismatched screenshot dimensions onto a shared canvas before diffing', () => {
    const base = createSolidPngBuffer(10, 10, [255, 255, 255, 255]);
    const head = createSolidPngBuffer(12, 14, [255, 255, 255, 255]);

    const result = compareScreenshots(base, head);
    expect(result.width).toBe(12);
    expect(result.height).toBe(14);
    expect(result.diffPixels).toBeGreaterThan(0);
    expect(result.diffRatio).toBeCloseTo(result.diffPixels / (12 * 14), 6);
    expect((result.overlapDiffPixels ?? 0) + (result.paddingDiffPixels ?? 0)).toBe(
      result.diffPixels,
    );
  });

  it('preserves original pixels when padding to a larger canvas', () => {
    const source = PNG.sync.read(createSolidPngBuffer(2, 2, [10, 20, 30, 255]));
    const padded = padPng(source, 4, 3);
    expect(padded.width).toBe(4);
    expect(padded.height).toBe(3);
    expect(padded.data[0]).toBe(10);
    expect(padded.data[1]).toBe(20);
    expect(padded.data[2]).toBe(30);
    expect(padded.data[3]).toBe(255);
    const extraPixelIdx = (4 * 2 + 3) << 2;
    expect(padded.data[extraPixelIdx + 3]).toBe(0);
  });

  it('throws a descriptive error when given invalid PNG bytes', () => {
    const valid = createSolidPngBuffer(4, 4, [0, 0, 0, 255]);
    expect(() => compareScreenshots(Buffer.from('not-a-png'), valid)).toThrow(
      /Failed to decode base screenshot PNG/,
    );
    expect(() => compareScreenshots(valid, Buffer.from('not-a-png'))).toThrow(
      /Failed to decode head screenshot PNG/,
    );
  });

  it('stores the original screenshots and a union-sized mask when dimensions differ', () => {
    const base = createSolidPngBuffer(10, 10, [255, 255, 255, 255]);
    const head = createSolidPngBuffer(12, 14, [255, 255, 255, 255]);
    const result = compareScreenshots(base, head);

    const basePng = decodeDataUrlPng(result.baseDataUrl);
    const headPng = decodeDataUrlPng(result.headDataUrl);
    const diffPng = decodeDataUrlPng(result.diffDataUrl);
    expect([basePng.width, basePng.height]).toEqual([10, 10]);
    expect([headPng.width, headPng.height]).toEqual([12, 14]);
    expect([diffPng.width, diffPng.height]).toEqual([12, 14]);

    // Overlap stays transparent, padding gets the translucent padding wash.
    expect(diffPng.data[3]).toBe(0);
    const paddingIdx = (12 * 13 + 11) << 2;
    expect([...diffPng.data.subarray(paddingIdx, paddingIdx + 4)]).toEqual([
      ...DIFF_PADDING_COLOR,
      DIFF_PADDING_ALPHA,
    ]);
    expect(result.paddingDiffPixels).toBe(12 * 14 - 10 * 10);
  });

  it('detects a single changed pixel without counting it as a visual change', () => {
    const base = createPngBuffer(200, 120, () => WHITE);
    const head = createPngBuffer(200, 120, (x, y) => (x === 10 && y === 10 ? [0, 0, 0] : WHITE));
    const result = compareScreenshots(base, head);
    expect(result.diffPixels).toBe(1);
    expect(result.regions).toEqual([{ x: 10, y: 10, width: 1, height: 1, pixels: 1 }]);
    expect(result.maxRegionPixels).toBe(1);
    expect(result.changed).toBe(false);
  });

  it.each([
    ['white', [255, 255, 255]],
    ['light checkerboard gray', [207, 207, 207]],
    ['dark checkerboard gray', [48, 48, 48]],
    ['mid gray', [128, 128, 128]],
  ] as Array<[string, Rgb]>)(
    'counts height-growth padding by geometry on a %s page',
    (_label, color) => {
      const base = createPngBuffer(100, 100, () => color);
      const head = createPngBuffer(100, 200, () => color);
      const result = compareScreenshots(base, head);
      expect(result.overlapDiffPixels).toBe(0);
      expect(result.paddingDiffPixels).toBe(100 * 100);
      expect(result.diffPixels).toBe(100 * 100);
      expect(result.diffRatio).toBe(0.5);
      expect(result.changed).toBe(true);
    },
  );

  it('excludes the corner covered by neither screenshot when width and height both change', () => {
    const base = createPngBuffer(200, 100, () => WHITE);
    const head = createPngBuffer(100, 200, () => WHITE);
    const result = compareScreenshots(base, head);
    expect([result.width, result.height]).toEqual([200, 200]);
    expect(result.overlapDiffPixels).toBe(0);
    // 100x100 only in base (right) plus 100x100 only in head (bottom).
    expect(result.paddingDiffPixels).toBe(20000);
    expect(result.diffRatio).toBe(20000 / 40000);

    const diffPng = decodeDataUrlPng(result.diffDataUrl);
    const neitherIdx = (200 * 150 + 150) << 2;
    expect(diffPng.data[neitherIdx + 3]).toBe(0);
  });

  it('keeps overlap coordinates aligned when the head is wider than the base', () => {
    const base = createPngBuffer(40, 30, () => WHITE);
    const head = createPngBuffer(60, 30, (x, y) =>
      x >= 5 && x < 9 && y >= 20 && y < 22 ? [0, 0, 0] : WHITE,
    );
    const result = compareScreenshots(base, head);
    expect(result.overlapDiffPixels).toBe(8);
    expect(result.regions).toEqual([{ x: 5, y: 20, width: 4, height: 2, pixels: 8 }]);

    const diffPng = decodeDataUrlPng(result.diffDataUrl);
    const changedIdx = (60 * 20 + 5) << 2;
    expect([...diffPng.data.subarray(changedIdx, changedIdx + 4)]).toEqual([
      ...DIFF_MASK_COLOR,
      255,
    ]);
    const untouchedIdx = (60 * 19 + 5) << 2;
    expect(diffPng.data[untouchedIdx + 3]).toBe(0);
  });

  it('treats fully transparent pixels on both sides as identical', () => {
    const transparent = createSolidPngBuffer(20, 20, [0, 0, 0, 0]);
    const result = compareScreenshots(transparent, transparent);
    expect(result.diffPixels).toBe(0);
    expect(result.changed).toBe(false);
    const opaque = createSolidPngBuffer(20, 20, [0, 0, 0, 255]);
    expect(compareScreenshots(transparent, opaque).overlapDiffPixels).toBeGreaterThan(0);
  });

  it('flags a small dense regression on a very large page that the ratio rule alone misses', () => {
    const base = createPngBuffer(1440, 8000, () => WHITE);
    const head = createPngBuffer(1440, 8000, (x, y) =>
      x >= 600 && x < 700 && y >= 4000 && y < 4100 ? [220, 38, 38] : WHITE,
    );
    const result = compareScreenshots(base, head);
    expect(result.diffPixels).toBe(10000);
    expect(result.diffRatio).toBeLessThan(0.001);
    expect(result.regions).toEqual([{ x: 600, y: 4000, width: 100, height: 100, pixels: 10000 }]);
    expect(result.changed).toBe(true);

    expect(result.changeReasons).toEqual(['region']);
    expect(result.summary).toBe(
      '1 region changed: 10,000 px at x=600, y=4000, 100x100. Main color change: #ffffff to #dc2626 (10,000 px). 10,000 pixels differ (0.09%): under the ratio threshold, counted because one region covers at least 100 px.',
    );

    // The legacy ratio-only behavior stays reachable for callers that need it.
    const ratioOnly = compareScreenshots(base, head, { minRegionPixels: Infinity });
    expect(ratioOnly.changed).toBe(false);
  });

  it('reports a vertical shift when a banner pushes otherwise identical content down', () => {
    const row = (y: number): Rgb => {
      const v = Math.imul(y + 1, 2654435761) >>> 24;
      return [v, 255 - v, (v * 7) & 255];
    };
    const base = createPngBuffer(400, 600, (_x, y) => row(y));
    const head = createPngBuffer(400, 640, (_x, y) => (y < 40 ? [255, 200, 0] : row(y - 40)));
    const result = compareScreenshots(base, head);
    expect(result.overlapDiffRatio).toBeGreaterThan(0.9);
    expect(result.verticalShift).toEqual({
      fromY: 0,
      deltaY: 40,
      comparedRows: 600,
      alignedDiffPixels: 0,
      alignedDiffRatio: 0,
    });

    const removed = compareScreenshots(head, base);
    expect(removed.verticalShift?.deltaY).toBe(-40);
    expect(removed.verticalShift?.alignedDiffPixels).toBe(0);
  });

  it('still reports the shift when a masked element exists on one side only', () => {
    const row = (y: number): Rgb => {
      const v = Math.imul(y + 1, 2654435761) >>> 24;
      return [v, 255 - v, (v * 7) & 255];
    };
    const base = createPngBuffer(400, 600, (_x, y) => row(y));
    // Head gains a 40px banner, and a masked widget painted gray sits over the moved content.
    const mask = { x: 300, y: 200, width: 80, height: 300 };
    const head = createPngBuffer(400, 640, (x, y) => {
      if (x >= mask.x && x < mask.x + mask.width && y >= mask.y && y < mask.y + mask.height) {
        return [128, 128, 128];
      }
      return y < 40 ? [255, 200, 0] : row(y - 40);
    });
    // Without the mask rectangle the match starts only below the widget.
    expect(compareScreenshots(base, head).verticalShift?.fromY).toBe(460);
    expect(compareScreenshots(base, head, { ignoreRects: [mask] }).verticalShift).toMatchObject({
      fromY: 0,
      deltaY: 40,
      alignedDiffPixels: 0,
    });
  });

  it('skips masked image reads when a shift cannot qualify', () => {
    const data = vi.fn(() => new Uint8Array(40 * 40 * 4));
    const image = {
      width: 40,
      height: 40,
      get data() {
        return data();
      },
    };
    const mask = [{ x: 0, y: 0, width: 5, height: 5 }];
    expect(detectVerticalShift(image, image, 0.01, mask)).toBeUndefined();
    expect(data).not.toHaveBeenCalled();
  });

  it('keeps empty fractional masks from hiding a change', () => {
    const base = createSolidPngBuffer(1, 1, [0, 0, 0, 255]);
    const head = createSolidPngBuffer(1, 1, [255, 255, 255, 255]);
    expect(
      compareScreenshots(base, head, {
        ignoreRects: [{ x: 0.25, y: 0.25, width: 0, height: 1 }],
      }).diffPixels,
    ).toBe(1);
  });

  it('measures movement in the columns available for alignment', () => {
    const row = (y: number): Rgb => (y % 2 ? WHITE : [0, 0, 0]);
    const base = createPngBuffer(100, 80, (_, y) => row(y));
    const head = createPngBuffer(100, 81, (_, y) => row(y - 1));
    for (const rect of [
      { x: 0, y: 0, width: 97, height: 81 },
      { x: 0, y: 81, width: 100, height: 10 },
    ]) {
      const result = compareScreenshots(base, head, { ignoreRects: [rect] });
      expect(result.verticalShift?.deltaY).toBe(1);
    }
  });

  it('ignores invisible RGB differences when checking for movement', () => {
    const first = createSolidPngBuffer(2, 3, [0, 0, 0, 0]);
    const hidden = createSolidPngBuffer(2, 3, [255, 0, 0, 0]);
    expect(describeCaptureDrift(first, hidden, 250)).toBeUndefined();
    const visible = createSolidPngBuffer(2, 3, [255, 0, 0, 1]);
    expect(describeCaptureDrift(first, visible, 250)).toContain('2x3');
  });

  it('describes where two captures of one page differ', () => {
    const still = createPngBuffer(200, 100, () => [255, 255, 255]);
    expect(describeCaptureDrift(still, Buffer.from(still), 250)).toBeUndefined();

    const moved = createPngBuffer(200, 100, (x, y) =>
      x >= 50 && x < 80 && y >= 10 && y < 30 ? [255, 0, 0] : [255, 255, 255],
    );
    expect(describeCaptureDrift(still, moved, 250)).toBe(
      'Content changed between two captures 250 ms apart at x=50, y=10, 30x20. An animated image, a canvas drawing or a late widget is still moving there: cover it with --mask.',
    );

    const taller = createPngBuffer(200, 140, () => [255, 255, 255]);
    expect(describeCaptureDrift(still, taller, 250)).toBe(
      'The page changed size between two captures 250 ms apart (200x100, then 200x140). Content is still loading or moving, so this check can differ from run to run.',
    );
  });

  it('reports the insertion point when something above it also changed', () => {
    const unique = (y: number): Rgb => [y & 255, (y >> 8) & 255, (y * 7) & 255];
    for (const bannerY of [300, 600]) {
      const base = createPngBuffer(400, 1000, (_x, y) => unique(y));
      const head = createPngBuffer(400, 1040, (x, y) => {
        if (y === 2 && x < 10) return [255, 0, 0];
        if (y < bannerY) return unique(y);
        return y < bannerY + 40 ? [255, 200, 0] : unique(y - 40);
      });
      expect(compareScreenshots(base, head).verticalShift).toEqual({
        fromY: bannerY,
        deltaY: 40,
        comparedRows: 1000 - bannerY,
        alignedDiffPixels: 0,
        alignedDiffRatio: 0,
      });
    }
  });

  it('does not take blank space below an in-place change for a shift', () => {
    const base = createPngBuffer(300, 900, (_x, y) => (y < 200 ? [y, 40, 90] : [255, 255, 255]));
    const head = createPngBuffer(300, 900, (_x, y) => (y < 200 ? [90, y, 40] : [255, 255, 255]));
    expect(compareScreenshots(base, head).verticalShift).toBeUndefined();
  });

  it('keeps a dense change counted when stray pixels surround it', () => {
    const block = (x: number, y: number) => x >= 600 && x < 630 && y >= 4000 && y < 4030;
    // One stray pixel per 16px tile in a 640px square around the block.
    const stray = (x: number, y: number) =>
      x >= 320 && x < 960 && y >= 3680 && y < 4320 && x % 16 === 5 && y % 16 === 5;
    const base = createPngBuffer(1440, 8000, () => [255, 255, 255]);
    const clean = compareScreenshots(
      base,
      createPngBuffer(1440, 8000, (x, y) => (block(x, y) ? [220, 0, 0] : [255, 255, 255])),
    );
    const noisy = compareScreenshots(
      base,
      createPngBuffer(1440, 8000, (x, y) =>
        block(x, y) || stray(x, y) ? [220, 0, 0] : [255, 255, 255],
      ),
    );
    expect(clean.changed).toBe(true);
    expect(noisy.diffPixels).toBeGreaterThan(clean.diffPixels);
    expect(noisy.diffRatio).toBeLessThan(0.001);
    expect(noisy.changed).toBe(true);
  });

  it('lets a region limit below the tile minimum take effect', () => {
    const base = createPngBuffer(1440, 1200, () => [255, 255, 255]);
    const head = createPngBuffer(1440, 1200, (x, y) =>
      x >= 100 && x < 102 && y >= 100 && y < 102 ? [220, 0, 0] : [255, 255, 255],
    );
    expect(compareScreenshots(base, head, { minRegionPixels: 5 }).changed).toBe(false);
    expect(compareScreenshots(base, head, { minRegionPixels: 4 }).changed).toBe(true);
    expect(compareScreenshots(base, head, { minRegionPixels: 1 }).changed).toBe(true);
  });

  it('does not report a vertical shift for an in-place change', () => {
    const base = createPngBuffer(200, 200, (_x, y) => [y, y, y]);
    const head = createPngBuffer(200, 200, (x, y) =>
      y >= 50 && y < 150 && x < 100 ? [255, 0, 0] : [y, y, y],
    );
    expect(compareScreenshots(base, head).verticalShift).toBeUndefined();
  });

  it.each([8, 10])('counts overlapping masks once with a %ipx head', (width) => {
    const base = createPngBuffer(10, 8, () => WHITE);
    const head = createPngBuffer(width, 8, (x, y) => (x < 8 && y >= 6 ? [0, 0, 0] : WHITE));
    const result = compareScreenshots(base, head, {
      ignoreRects: [
        { x: 6, y: 0, width: 4, height: 4 },
        { x: 7, y: 2, width: 5, height: 4 },
      ],
    });
    expect(result.ignoredPixels).toBe(22);
    expect(result.overlapDiffPixels).toBe(16);
    expect(result.paddingDiffPixels).toBe(width === 8 ? 4 : 0);
    expect(result.diffRatio).toBe((width === 8 ? 20 : 16) / 58);
    expect(result.overlapDiffRatio).toBe(16 / (width === 8 ? 54 : 58));
  });

  it('ignores masked rectangles on both sides, including in padding', () => {
    const base = createPngBuffer(100, 100, () => WHITE);
    const head = createPngBuffer(100, 120, (x, y) =>
      x >= 20 && x < 70 && y >= 20 && y < 45 ? [128, 128, 128] : WHITE,
    );
    const unmasked = compareScreenshots(base, head);
    expect(unmasked.overlapDiffPixels).toBe(50 * 25);

    const masked = compareScreenshots(base, head, {
      ignoreRects: [
        { x: 20, y: 20, width: 50, height: 25 },
        { x: 0, y: 110, width: 100, height: 10 },
        { x: 500, y: 500, width: 10, height: 10 },
      ],
    });
    expect(masked.overlapDiffPixels).toBe(0);
    expect(masked.paddingDiffPixels).toBe(100 * 10);
    expect(masked.ignoredPixels).toBe(50 * 25 + 100 * 10);
    expect(masked.regions).toEqual([]);
  });

  it('groups separate diff clusters into separate regions sorted top to bottom', () => {
    const mask = new Uint8Array(100 * 100 * 4);
    const paint = (x: number, y: number, alpha = 255) => {
      mask[(y * 100 + x) * 4 + 3] = alpha;
    };
    paint(90, 80);
    paint(91, 81);
    paint(5, 5);
    paint(40, 40, 96);
    const found = findDiffRegions(mask, 100, 100);
    expect(found.regionCount).toBe(2);
    expect(found.maxRegionPixels).toBe(2);
    expect(found.regions).toEqual([
      { x: 5, y: 5, width: 1, height: 1, pixels: 1 },
      { x: 90, y: 80, width: 2, height: 2, pixels: 2 },
    ]);
    expect(findDiffRegions(mask, 100, 100, 1).regions).toEqual([
      { x: 90, y: 80, width: 2, height: 2, pixels: 2 },
    ]);
  });

  it('does not count scattered single pixels as a region-sized change, but still lists them', () => {
    const WHITE_PIXEL: Rgb = [255, 255, 255];
    // One changed pixel in each of 400 adjacent 16px tiles: 400 px in total, far below 0.1%.
    const base = createPngBuffer(1440, 1200, () => WHITE_PIXEL);
    const head = createPngBuffer(1440, 1200, (x, y) =>
      x < 320 && y >= 400 && y < 720 && x % 16 === 8 && y % 16 === 8 ? [0, 0, 0] : WHITE_PIXEL,
    );
    const scattered = compareScreenshots(base, head);
    expect(scattered.diffPixels).toBe(400);
    expect(scattered.diffRatio).toBeLessThan(0.001);
    expect(scattered.maxRegionPixels).toBe(400);
    expect(scattered.regionCount).toBe(1);
    expect(scattered.changed).toBe(false);

    // A one pixel line of the same length is a visible change.
    const line = createPngBuffer(1440, 1200, (x, y) =>
      y === 500 && x < 400 ? [0, 0, 0] : WHITE_PIXEL,
    );
    const lined = compareScreenshots(base, line);
    expect(lined.diffPixels).toBe(400);
    expect(lined.changed).toBe(true);
  });

  it('turns the region rule off when the minimum region size is zero', () => {
    const WHITE_PIXEL: Rgb = [255, 255, 255];
    const image = createPngBuffer(300, 300, () => WHITE_PIXEL);
    expect(compareScreenshots(image, image, { minRegionPixels: 0 }).changed).toBe(false);

    const block = createPngBuffer(1440, 1200, (x, y) =>
      x < 20 && y < 20 ? [0, 0, 0] : WHITE_PIXEL,
    );
    const large = createPngBuffer(1440, 1200, () => WHITE_PIXEL);
    expect(compareScreenshots(large, block).changed).toBe(true);
    expect(compareScreenshots(large, block, { minRegionPixels: 0 }).changed).toBe(false);
  });

  it('explains each result in plain words and names why it counts as a visual change', () => {
    const white = createPngBuffer(144, 800, () => [255, 255, 255]);
    expect(compareScreenshots(white, white)).toMatchObject({
      changed: false,
      changeReasons: [],
      summary: 'No pixel differences.',
    });

    const stray = compareScreenshots(
      white,
      createPngBuffer(144, 800, (x, y) => (x === 5 && y === 5 ? [220, 0, 0] : [255, 255, 255])),
    );
    expect(stray.summary).toBe(
      '1 pixel differs (0.00%). Not counted as a visual change: below the ratio and region limits.',
    );

    const taller = compareScreenshots(
      createPngBuffer(400, 300, () => [255, 255, 255]),
      createPngBuffer(380, 340, () => [255, 255, 255]),
    );
    expect(taller.changeReasons).toEqual(['ratio', 'size']);
    expect(taller.summary).toBe(
      'Head is 40px taller and 20px narrower than base. 21,200 pixels differ (15.59%).',
    );
  });

  it('leaves masked pixels out of the ratios', () => {
    const base = createPngBuffer(100, 100, () => [255, 255, 255]);
    const head = createPngBuffer(100, 100, (x, y) =>
      x < 10 && y < 10 ? [220, 0, 0] : [255, 255, 255],
    );
    const result = compareScreenshots(base, head, {
      ignoreRects: [{ x: 0, y: 50, width: 100, height: 50 }],
    });
    expect(result.ignoredPixels).toBe(5000);
    expect(result.diffPixels).toBe(100);
    expect(result.diffRatio).toBe(100 / 5000);
    expect(result.overlapDiffRatio).toBe(100 / 5000);
  });
});

it('compresses large flat changes without altering the mask pixels', () => {
  const base = createSolidPngBuffer(400, 100, [255, 255, 255, 255]);
  const head = createSolidPngBuffer(400, 500, [255, 255, 255, 255]);
  const result = compareScreenshots(base, head);
  const mask = decodeDataUrlPng(result.diffDataUrl);
  const expected = Buffer.alloc(400 * 500 * 4);
  expected.fill(Buffer.from([...DIFF_PADDING_COLOR, DIFF_PADDING_ALPHA]), 400 * 100 * 4);
  expect(mask.data.equals(expected)).toBe(true);
  const previous = PNG.sync.write(mask, { filterType: 0 });
  expect(Buffer.from(result.diffDataUrl.split(',')[1], 'base64').length).toBeLessThan(
    previous.length / 4,
  );
});

import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { compareScreenshots, padPng } from './visual-diff.js';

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
  return PNG.sync.write(png);
}

describe('visual-diff', () => {
  it('returns zero diffPixels for identical PNG buffers', () => {
    const base = createSolidPngBuffer(10, 10, [30, 64, 175, 255]);
    const head = createSolidPngBuffer(10, 10, [30, 64, 175, 255]);

    const result = compareScreenshots(base, head);
    expect(result.width).toBe(10);
    expect(result.height).toBe(10);
    expect(result.diffPixels).toBe(0);
    expect(result.diffRatio).toBe(0);
    expect(result.baseDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(result.headDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(result.diffDataUrl.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('pads mismatched screenshot dimensions onto a shared canvas before diffing', () => {
    const base = createSolidPngBuffer(10, 10, [255, 255, 255, 255]);
    const head = createSolidPngBuffer(12, 14, [255, 255, 255, 255]);

    const result = compareScreenshots(base, head);
    expect(result.width).toBe(12);
    expect(result.height).toBe(14);
    expect(result.diffPixels).toBeGreaterThan(0);
    expect(result.diffRatio).toBeCloseTo(result.diffPixels / (12 * 14), 6);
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
});

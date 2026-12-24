import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import {
  DIFF_MASK_COLOR,
  DIFF_PADDING_ALPHA,
  DIFF_PADDING_COLOR,
  encodeDiffMask,
  readPngSize,
} from './diff-mask.js';

const PIXELS = [
  [0, 0, 0, 0],
  [...DIFF_MASK_COLOR, 255],
  [...DIFF_PADDING_COLOR, DIFF_PADDING_ALPHA],
];

describe('diff mask', () => {
  it.each([1, 2, 3, 4, 5, 8, 9, 33])(
    'keeps every pixel of a mask that is %i pixels wide',
    (width) => {
      const height = 7;
      const rgba = Uint8Array.from(
        Array.from(
          { length: width * height },
          (_, i) => PIXELS[(i * 7 + (i >> 2)) % 3] ?? [],
        ).flat(),
      );
      const png = encodeDiffMask(rgba, width, height);
      const decoded = PNG.sync.read(png);
      expect([decoded.width, decoded.height]).toEqual([width, height]);
      expect(decoded.data.equals(rgba)).toBe(true);
      expect(readPngSize(png)).toEqual({ width, height });
    },
  );

  it('writes a blank mask without pixel data to read', () => {
    const blank = encodeDiffMask(undefined, 1440, 900);
    expect(blank.equals(encodeDiffMask(new Uint8Array(1440 * 900 * 4), 1440, 900))).toBe(true);
    expect(PNG.sync.read(blank).data.every((byte) => byte === 0)).toBe(true);
    expect(blank.length).toBeLessThan(1000);
  });

  it('rejects data without a PNG header', () => {
    const png = encodeDiffMask(undefined, 4, 4);
    for (const bad of [Buffer.from('invalid'), png.subarray(0, 8), png.subarray(8)]) {
      expect(() => readPngSize(bad)).toThrow('PNG header');
    }
  });
});

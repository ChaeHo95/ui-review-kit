import { PNG } from 'pngjs';
import { expect, it } from 'vitest';
import { composeDiffOverlay, findMaskRegions } from './visual-overlay.js';

it('reuses the decoded mask after locating changes and preserves both screenshots', () => {
  const base = new PNG({ width: 32, height: 32 });
  const head = new PNG({ width: 32, height: 28 });
  const mask = new PNG({ width: 32, height: 32 });
  base.data.fill(100);
  head.data.fill(200);
  mask.data.fill(0);
  const index = (x: number, y: number) => (y * 32 + x) * 4;
  mask.data.set([255, 0, 255, 255], index(16, 16));
  mask.data.set([100, 0, 255, 128], index(1, 31));
  const expected = findMaskRegions(mask);
  const original = mask.data;
  const { png, regions } = composeDiffOverlay(base, head, mask);
  const pixel = (x: number, y: number) =>
    Array.from(png.data.subarray(index(x, y), index(x, y) + 4));
  expect(regions).toEqual(expected);
  expect(pixel(0, 0)).toEqual([233, 233, 233, 255]);
  expect(pixel(16, 16)).toEqual([255, 0, 255, 255]);
  expect(pixel(12, 12)).toEqual([37, 99, 235, 255]);
  expect(pixel(1, 31)).toEqual([146, 96, 224, 255]);
  expect(base.data.every((v) => v === 100)).toBe(true);
  expect(head.data.every((v) => v === 200)).toBe(true);
  expect(png.data === original).toBe(true);
});

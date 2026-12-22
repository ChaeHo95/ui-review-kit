import {
  DIFF_MASK_COLOR,
  DIFF_PADDING_COLOR,
  findDiffRegions,
  type DiffRegion,
  type PixelRect,
} from '@ui-review-kit/core';
import { PNG } from 'pngjs';

const REGION_BOX_COLOR: [number, number, number] = [37, 99, 235];
const REGION_BOX_MARGIN = 4;
const REGION_BOX_THICKNESS = 2;
const CROP_MARGIN = 48;
const EMPTY_CANVAS_GRAY = 60;
// Share of the original contrast that survives, so the magenta diff stays the loudest color.
const BACKGROUND_CONTRAST = 0.4;

export function findMaskRegions(diffPng: PNG): DiffRegion[] {
  return findDiffRegions(diffPng.data, diffPng.width, diffPng.height).regions;
}

function drawBox(png: PNG, region: PixelRect): void {
  const left = Math.max(0, region.x - REGION_BOX_MARGIN);
  const top = Math.max(0, region.y - REGION_BOX_MARGIN);
  const right = Math.min(png.width - 1, region.x + region.width - 1 + REGION_BOX_MARGIN);
  const bottom = Math.min(png.height - 1, region.y + region.height - 1 + REGION_BOX_MARGIN);

  const paint = (x: number, y: number): void => {
    if (x < 0 || y < 0 || x >= png.width || y >= png.height) {
      return;
    }
    const offset = (y * png.width + x) * 4;
    png.data[offset] = REGION_BOX_COLOR[0];
    png.data[offset + 1] = REGION_BOX_COLOR[1];
    png.data[offset + 2] = REGION_BOX_COLOR[2];
    png.data[offset + 3] = 255;
  };

  for (let t = 0; t < REGION_BOX_THICKNESS; t += 1) {
    for (let x = left; x <= right; x += 1) {
      paint(x, top + t);
      paint(x, bottom - t);
    }
    for (let y = top; y <= bottom; y += 1) {
      paint(left + t, y);
      paint(right - t, y);
    }
  }
}

/**
 * Overwrites the request-local mask after region detection. Renders it over a washed-out grayscale head screenshot and outlines each changed
 * region, so the location of a change is readable without flipping between three images.
 */
export function composeDiffOverlay(
  basePng: PNG,
  headPng: PNG,
  diffPng: PNG,
): { png: PNG; regions: DiffRegion[] } {
  const { width, height } = diffPng;
  const regions = findMaskRegions(diffPng);
  const out = diffPng;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const source =
        x < headPng.width && y < headPng.height
          ? headPng
          : x < basePng.width && y < basePng.height
            ? basePng
            : undefined;

      let gray = EMPTY_CANVAS_GRAY;
      if (source) {
        const sourceOffset = (y * source.width + x) * 4;
        const luminance =
          0.299 * (source.data[sourceOffset] ?? 0) +
          0.587 * (source.data[sourceOffset + 1] ?? 0) +
          0.114 * (source.data[sourceOffset + 2] ?? 0);
        gray = 255 - (255 - luminance) * BACKGROUND_CONTRAST;
      }

      const offset = (y * width + x) * 4;
      const alpha = (diffPng.data[offset + 3] ?? 0) / 255;
      out.data[offset] = Math.round(gray * (1 - alpha) + (diffPng.data[offset] ?? 0) * alpha);
      out.data[offset + 1] = Math.round(
        gray * (1 - alpha) + (diffPng.data[offset + 1] ?? 0) * alpha,
      );
      out.data[offset + 2] = Math.round(
        gray * (1 - alpha) + (diffPng.data[offset + 2] ?? 0) * alpha,
      );
      out.data[offset + 3] = 255;
    }
  }

  for (const region of regions) {
    drawBox(out, region);
  }

  return { png: out, regions };
}

/** Expands a region by a context margin and clamps it to the image it will be cut from. */
export function resolveCropRect(region: PixelRect, png: PNG): PixelRect | undefined {
  const left = Math.max(0, region.x - CROP_MARGIN);
  const top = Math.max(0, region.y - CROP_MARGIN);
  const right = Math.min(png.width, region.x + region.width + CROP_MARGIN);
  const bottom = Math.min(png.height, region.y + region.height + CROP_MARGIN);
  if (right <= left || bottom <= top) {
    return undefined;
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function cropPng(png: PNG, rect: PixelRect): PNG {
  const cropped = new PNG({ width: rect.width, height: rect.height });
  PNG.bitblt(png, cropped, rect.x, rect.y, rect.width, rect.height, 0, 0);
  return cropped;
}

type Size = { width: number; height: number };

/**
 * The parts of the comparison canvas that only one screenshot covers: a strip below the
 * shorter one and a strip beside the narrower one. The larger strip comes first.
 */
export function findSizeChangeRects(base: Size, head: Size): PixelRect[] {
  const rects: PixelRect[] = [];
  const minHeight = Math.min(base.height, head.height);
  const maxHeight = Math.max(base.height, head.height);
  const minWidth = Math.min(base.width, head.width);
  const maxWidth = Math.max(base.width, head.width);
  if (maxHeight > minHeight) {
    // Below the shared rows only the taller image contributes pixels.
    const taller = base.height > head.height ? base : head;
    rects.push({ x: 0, y: minHeight, width: taller.width, height: maxHeight - minHeight });
  }
  if (maxWidth > minWidth) {
    rects.push({ x: minWidth, y: 0, width: maxWidth - minWidth, height: minHeight });
  }
  return rects.sort((a, b) => b.width * b.height - a.width * a.height);
}

export const DIFF_LEGEND = {
  changedPixels: `rgb(${DIFF_MASK_COLOR.join(', ')})`,
  // Translucent wash over area that exists in only one of the two screenshots.
  sizeChange: `rgb(${DIFF_PADDING_COLOR.join(', ')})`,
  regionOutline: `rgb(${REGION_BOX_COLOR.join(', ')})`,
};

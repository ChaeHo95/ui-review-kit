import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import type { ScreenshotComparison } from './types.js';

export const DIFF_MASK_COLOR: [number, number, number] = [236, 72, 153];

export function padPng(png: PNG, targetWidth: number, targetHeight: number): PNG {
  if (png.width === targetWidth && png.height === targetHeight) {
    return png;
  }

  const padded = new PNG({ width: targetWidth, height: targetHeight, fill: true });
  padded.data.fill(0);
  PNG.bitblt(png, padded, 0, 0, png.width, png.height, 0, 0);
  return padded;
}

function pngToDataUrl(buffer: Buffer): string {
  return `data:image/png;base64,${buffer.toString('base64')}`;
}

export function compareScreenshots(baseBuffer: Buffer, headBuffer: Buffer): ScreenshotComparison {
  let basePng: PNG;
  let headPng: PNG;

  try {
    basePng = PNG.sync.read(baseBuffer);
  } catch (error) {
    throw new Error(
      `Failed to decode base screenshot PNG: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  try {
    headPng = PNG.sync.read(headBuffer);
  } catch (error) {
    throw new Error(
      `Failed to decode head screenshot PNG: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  if (basePng.width <= 0 || basePng.height <= 0 || headPng.width <= 0 || headPng.height <= 0) {
    throw new Error('Screenshot PNG dimensions must be positive.');
  }

  const baseWidth = basePng.width;
  const baseHeight = basePng.height;
  const headWidth = headPng.width;
  const headHeight = headPng.height;

  const width = Math.max(baseWidth, headWidth);
  const height = Math.max(baseHeight, headHeight);

  const paddedBase = padPng(basePng, width, height);
  const paddedHead = padPng(headPng, width, height);
  const diffPng = new PNG({ width, height, fill: true });
  diffPng.data.fill(0);

  const diffPixels = pixelmatch(paddedBase.data, paddedHead.data, diffPng.data, width, height, {
    threshold: 0.1,
    includeAA: false,
    diffMask: true,
    diffColor: DIFF_MASK_COLOR,
  });

  const overlapWidth = Math.min(baseWidth, headWidth);
  const overlapHeight = Math.min(baseHeight, headHeight);
  let overlapDiffPixels = 0;
  let paddingDiffPixels = 0;

  if (baseWidth === headWidth && baseHeight === headHeight) {
    overlapDiffPixels = diffPixels;
  } else
    for (let y = 0; y < height; y += 1) {
      const rowOffset = y * width;
      for (let x = 0; x < width; x += 1) {
        const alpha = diffPng.data[((rowOffset + x) << 2) + 3];
        if (alpha > 0) {
          if (x < overlapWidth && y < overlapHeight) {
            overlapDiffPixels += 1;
          } else {
            paddingDiffPixels += 1;
          }
        }
      }
    }

  const totalPixels = width * height;
  const diffRatio = totalPixels > 0 ? diffPixels / totalPixels : 0;
  const overlapPixels = overlapWidth * overlapHeight;
  const overlapDiffRatio = overlapPixels > 0 ? overlapDiffPixels / overlapPixels : 0;

  return {
    baseDataUrl: pngToDataUrl(paddedBase === basePng ? baseBuffer : PNG.sync.write(paddedBase)),
    headDataUrl: pngToDataUrl(paddedHead === headPng ? headBuffer : PNG.sync.write(paddedHead)),
    diffDataUrl: pngToDataUrl(PNG.sync.write(diffPng)),
    width,
    height,
    diffPixels,
    diffRatio,
    baseWidth,
    baseHeight,
    headWidth,
    headHeight,
    overlapDiffPixels,
    overlapDiffRatio,
    paddingDiffPixels,
  };
}

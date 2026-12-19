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

function pngToDataUrl(png: PNG): string {
  const buffer = PNG.sync.write(png);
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

  const width = Math.max(basePng.width, headPng.width);
  const height = Math.max(basePng.height, headPng.height);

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

  const totalPixels = width * height;
  const diffRatio = totalPixels > 0 ? diffPixels / totalPixels : 0;

  return {
    baseDataUrl: pngToDataUrl(paddedBase),
    headDataUrl: pngToDataUrl(paddedHead),
    diffDataUrl: pngToDataUrl(diffPng),
    width,
    height,
    diffPixels,
    diffRatio,
  };
}

import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { markColorChanges } from './color-changes.js';
import {
  DIFF_MASK_COLOR,
  DIFF_PADDING_ALPHA,
  DIFF_PADDING_COLOR,
  encodeDiffMask,
  readPngSize,
} from './diff-mask.js';
import type {
  ColorChange,
  VisualChangeReason,
  DiffRegion,
  PixelRect,
  ScreenshotComparison,
  VerticalShift,
} from './types.js';

export const DEFAULT_VISUAL_THRESHOLD = 0.001;
export const DEFAULT_VISUAL_MIN_REGION_PIXELS = 100;
export const MAX_DIFF_REGIONS = 50;

const REGION_TILE_SIZE = 16;
// A 16px tile needs this many changed pixels (about 2%) to count as part of a real change.
// A 1px line through a tile holds 16.
const REGION_DENSE_TILE_MIN_PIXELS = 6;
// The part below a shift must match this well, row for row, once it is moved back.
const SHIFT_MIN_MATCH_RATIO = 0.8;
const PIXELMATCH_THRESHOLD = 0.1;
const SHIFT_MIN_OVERLAP_RATIO = 0.05;
const SHIFT_MIN_ROWS = 32;

export type CompareScreenshotsOptions = {
  /** Rectangles in page pixels that are excluded from the comparison on both sides. */
  ignoreRects?: PixelRect[];
  visualThreshold?: number;
  minRegionPixels?: number;
};

export function padPng(png: PNG, targetWidth: number, targetHeight: number): PNG {
  if (png.width === targetWidth && png.height === targetHeight) {
    return png;
  }

  const padded = new PNG({ width: targetWidth, height: targetHeight });
  PNG.bitblt(png, padded, 0, 0, png.width, png.height, 0, 0);
  return padded;
}

function pngToDataUrl(buffer: Buffer): string {
  return `data:image/png;base64,${buffer.toString('base64')}`;
}

function decode<T>(label: 'base' | 'head', read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw new Error(
      `Failed to decode ${label} screenshot PNG: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

// Returns the top-left width x height block as tightly packed rows. Shares memory when possible.
function cropRows(
  data: Uint8Array,
  sourceWidth: number,
  width: number,
  height: number,
  bytesPerPixel: number,
): Uint8Array {
  if (sourceWidth === width) {
    return data.subarray(0, width * height * bytesPerPixel);
  }
  const cropped = new Uint8Array(width * height * bytesPerPixel);
  const rowBytes = width * bytesPerPixel;
  for (let y = 0; y < height; y += 1) {
    const start = y * sourceWidth * bytesPerPixel;
    cropped.set(data.subarray(start, start + rowBytes), y * rowBytes);
  }
  return cropped;
}

function buildIgnoreMask(
  width: number,
  height: number,
  rects: PixelRect[] | undefined,
): { data: Uint8Array; pixels: number } | undefined {
  if (!rects || rects.length === 0) {
    return undefined;
  }
  let mask: Uint8Array | undefined;
  let start = width * height;
  let end = 0;
  for (const rect of rects) {
    if (!(rect.width > 0 && rect.height > 0)) continue;
    const left = Math.max(0, Math.floor(rect.x));
    const top = Math.max(0, Math.floor(rect.y));
    const right = Math.min(width, Math.ceil(rect.x + rect.width));
    const bottom = Math.min(height, Math.ceil(rect.y + rect.height));
    if (!(right > left && bottom > top)) {
      continue;
    }
    mask ??= new Uint8Array(width * height);
    start = Math.min(start, top * width + left);
    end = Math.max(end, (bottom - 1) * width + right);
    for (let y = top; y < bottom; y += 1) {
      mask.fill(1, y * width + left, y * width + right);
    }
  }
  if (!mask) return undefined;
  // Count the union once, within the span touched by the clipped rectangles.
  let pixels = 0;
  for (let i = start; i < end; i += 1) pixels += mask[i] ?? 0;
  return { data: mask, pixels };
}

/**
 * Groups opaque mask pixels into rectangular regions by flood-filling a coarse tile grid.
 * Semi-transparent pixels (padding wash) are not part of any region.
 */
export function findDiffRegions(
  maskData: Uint8Array,
  width: number,
  height: number,
  limit = MAX_DIFF_REGIONS,
  denseTileMinPixels = REGION_DENSE_TILE_MIN_PIXELS,
): {
  regions: DiffRegion[];
  regionCount: number;
  maxRegionPixels: number;
  /** Most changed pixels in one group of adjacent tiles that each hold a real change, not scatter. */
  maxDenseRegionPixels: number;
} {
  const tilesX = Math.ceil(width / REGION_TILE_SIZE);
  const tilesY = Math.ceil(height / REGION_TILE_SIZE);
  const tileCount = tilesX * tilesY;
  const counts = new Uint32Array(tileCount);
  const minX = new Int32Array(tileCount).fill(width);
  const minY = new Int32Array(tileCount).fill(height);
  const maxX = new Int32Array(tileCount).fill(-1);
  const maxY = new Int32Array(tileCount).fill(-1);
  let any = false;

  for (let y = 0; y < height; y += 1) {
    const tileRow = Math.floor(y / REGION_TILE_SIZE) * tilesX;
    let offset = y * width * 4 + 3;
    for (let x = 0; x < width; x += 1, offset += 4) {
      if (maskData[offset] !== 255) {
        continue;
      }
      const tile = tileRow + Math.floor(x / REGION_TILE_SIZE);
      counts[tile] = (counts[tile] ?? 0) + 1;
      if (x < (minX[tile] ?? 0)) minX[tile] = x;
      if (x > (maxX[tile] ?? 0)) maxX[tile] = x;
      if (y < (minY[tile] ?? 0)) minY[tile] = y;
      if (y > (maxY[tile] ?? 0)) maxY[tile] = y;
      any = true;
    }
  }

  if (!any) {
    return { regions: [], regionCount: 0, maxRegionPixels: 0, maxDenseRegionPixels: 0 };
  }

  const visited = new Uint8Array(tileCount);
  let maxDenseRegionPixels = 0;
  const stack: number[] = [];
  const all: DiffRegion[] = [];

  for (let start = 0; start < tileCount; start += 1) {
    if (visited[start] || !counts[start]) {
      continue;
    }
    visited[start] = 1;
    stack.push(start);
    let left = width;
    let top = height;
    let right = -1;
    let bottom = -1;
    let pixels = 0;

    while (stack.length > 0) {
      const tile = stack.pop() ?? 0;
      pixels += counts[tile] ?? 0;
      left = Math.min(left, minX[tile] ?? left);
      top = Math.min(top, minY[tile] ?? top);
      right = Math.max(right, maxX[tile] ?? right);
      bottom = Math.max(bottom, maxY[tile] ?? bottom);

      const tx = tile % tilesX;
      const ty = (tile - tx) / tilesX;
      for (let ny = Math.max(0, ty - 1); ny <= Math.min(tilesY - 1, ty + 1); ny += 1) {
        for (let nx = Math.max(0, tx - 1); nx <= Math.min(tilesX - 1, tx + 1); nx += 1) {
          const next = ny * tilesX + nx;
          if (!visited[next] && counts[next]) {
            visited[next] = 1;
            stack.push(next);
          }
        }
      }
    }

    all.push({ x: left, y: top, width: right - left + 1, height: bottom - top + 1, pixels });
  }

  // Density is judged per tile and dense tiles are grouped on their own. Judging the average of a
  // whole region would let stray pixels around a real change dilute it below the limit, so more
  // changed pixels could turn a visual change into no change.
  visited.fill(0);
  for (let start = 0; start < tileCount; start += 1) {
    if (visited[start] || (counts[start] ?? 0) < denseTileMinPixels) {
      continue;
    }
    visited[start] = 1;
    stack.push(start);
    let pixels = 0;
    while (stack.length > 0) {
      const tile = stack.pop() ?? 0;
      pixels += counts[tile] ?? 0;
      const tx = tile % tilesX;
      const ty = (tile - tx) / tilesX;
      for (let ny = Math.max(0, ty - 1); ny <= Math.min(tilesY - 1, ty + 1); ny += 1) {
        for (let nx = Math.max(0, tx - 1); nx <= Math.min(tilesX - 1, tx + 1); nx += 1) {
          const next = ny * tilesX + nx;
          if (!visited[next] && (counts[next] ?? 0) >= denseTileMinPixels) {
            visited[next] = 1;
            stack.push(next);
          }
        }
      }
    }
    maxDenseRegionPixels = Math.max(maxDenseRegionPixels, pixels);
  }

  let maxRegionPixels = 0;
  for (const region of all) {
    maxRegionPixels = Math.max(maxRegionPixels, region.pixels);
  }

  const regions = [...all]
    .sort((a, b) => b.pixels - a.pixels)
    .slice(0, Math.max(0, limit))
    .sort((a, b) => a.y - b.y || a.x - b.x);

  return { regions, regionCount: all.length, maxRegionPixels, maxDenseRegionPixels };
}

type PixelGrid = { data: Uint8Array; width: number; height: number };

/**
 * Returns a copy with the columns that any mask rectangle touches set to zero. A masked
 * element sits at a different height on each side once content moves, so those columns
 * cannot take part in a row-by-row match.
 */
function blankMaskedColumns(png: PixelGrid, skip: Uint8Array): PixelGrid {
  const { width, height } = png;
  const data = new Uint8Array(png.data);
  for (let x = 0; x < width; x += 1) {
    if (!skip[x]) {
      continue;
    }
    for (let y = 0; y < height; y += 1) {
      const offset = (y * width + x) * 4;
      data[offset] = 0;
      data[offset + 1] = 0;
      data[offset + 2] = 0;
      data[offset + 3] = 0;
    }
  }
  return { data, width, height };
}

function hashRows(png: PixelGrid): Uint32Array {
  const { width, height } = png;
  const bytes = png.data.byteOffset % 4 === 0 ? png.data : new Uint8Array(png.data); // copy realigns
  const words = new Uint32Array(bytes.buffer, bytes.byteOffset, width * height);
  const hashes = new Uint32Array(height);
  for (let y = 0; y < height; y += 1) {
    let hash = 2166136261;
    const end = (y + 1) * width;
    for (let i = y * width; i < end; i += 1) {
      hash = Math.imul(hash ^ (words[i] ?? 0), 16777619);
    }
    hashes[y] = hash >>> 0;
  }
  return hashes;
}

/**
 * Detects content that only moved vertically (for example after a banner was inserted above it).
 * Returns the shift only when re-aligning the rows removes at least half of the overlap diff.
 */
export function detectVerticalShift(
  baseImage: PixelGrid,
  headImage: PixelGrid,
  overlapDiffRatio: number,
  ignoreRects: readonly PixelRect[] = [],
): VerticalShift | undefined {
  const width = baseImage.width;
  const overlapHeight = Math.min(baseImage.height, headImage.height);
  if (
    width !== headImage.width ||
    overlapHeight < SHIFT_MIN_ROWS ||
    overlapDiffRatio < SHIFT_MIN_OVERLAP_RATIO
  ) {
    return undefined;
  }

  const height = Math.max(baseImage.height, headImage.height);
  const skip = new Uint8Array(width);
  let comparedWidth = width;
  for (const rect of ignoreRects) {
    if (!(rect.width > 0 && rect.height > 0 && rect.y < height && rect.y + rect.height > 0))
      continue;
    const left = Math.max(0, Math.floor(rect.x));
    const right = Math.min(width, Math.ceil(rect.x + rect.width));
    for (let x = left; x < right; x += 1) {
      if (skip[x]) continue;
      skip[x] = 1;
      comparedWidth -= 1;
    }
  }
  if (!comparedWidth) return undefined;
  const basePng = comparedWidth === width ? baseImage : blankMaskedColumns(baseImage, skip);
  const headPng = comparedWidth === width ? headImage : blankMaskedColumns(headImage, skip);

  const baseHashes = hashRows(basePng);
  const headHashes = hashRows(headPng);

  let fromY = 0;
  while (fromY < overlapHeight && baseHashes[fromY] === headHashes[fromY]) {
    fromY += 1;
  }
  if (fromY >= overlapHeight) {
    return undefined;
  }

  // Only rows that are unique in base can vote, so repeated blank rows do not create false matches.
  const baseRowByHash = new Map<number, number>();
  for (let y = fromY; y < basePng.height; y += 1) {
    const hash = baseHashes[y] ?? 0;
    baseRowByHash.set(hash, baseRowByHash.has(hash) ? -1 : y);
  }

  const votes = new Map<number, number>();
  for (let y = fromY; y < headPng.height; y += 1) {
    const baseY = baseRowByHash.get(headHashes[y] ?? 0);
    if (baseY === undefined || baseY < 0 || baseY === y) {
      continue;
    }
    const delta = y - baseY;
    votes.set(delta, (votes.get(delta) ?? 0) + 1);
  }

  // The height delta is the most likely shift; unique-row votes cover same-height reflows.
  const candidates = new Set<number>(
    [...votes.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([delta]) => delta),
  );
  if (headPng.height !== basePng.height) {
    candidates.add(headPng.height - basePng.height);
  }

  // A change above the insertion point (a date in the header, for example) must not move the
  // reported start, so each candidate looks for the first row from which the rest of the page
  // matches once it is moved back.
  let deltaY = 0;
  let baseStart = 0;
  let comparedRows = 0;
  let bestMatched = 0;
  for (const delta of candidates) {
    const low = delta > 0 ? fromY : fromY - delta;
    const high = Math.min(basePng.height, headPng.height - delta);
    let matched = 0;
    let start = -1;
    let startMatched = 0;
    for (let y = high - 1; y >= low; y -= 1) {
      if (baseHashes[y] !== headHashes[y + delta]) {
        continue;
      }
      matched += 1;
      if (matched / (high - y) >= SHIFT_MIN_MATCH_RATIO) {
        start = y;
        startMatched = matched;
      }
    }
    if (start < 0 || high - start < SHIFT_MIN_ROWS / 2 || startMatched <= bestMatched) {
      continue;
    }
    bestMatched = startMatched;
    deltaY = delta;
    baseStart = start;
    comparedRows = high - start;
  }
  if (deltaY === 0) {
    return undefined;
  }

  const rowBytes = width * 4;
  const countDiff = (headStart: number, rows: number): number =>
    pixelmatch(
      basePng.data.subarray(baseStart * rowBytes, (baseStart + rows) * rowBytes),
      headPng.data.subarray(headStart * rowBytes, (headStart + rows) * rowBytes),
      undefined,
      width,
      rows,
      { threshold: PIXELMATCH_THRESHOLD, includeAA: false },
    );
  const alignedDiffPixels = countDiff(baseStart + deltaY, comparedRows);
  const alignedDiffRatio = alignedDiffPixels / (comparedWidth * comparedRows);
  if (alignedDiffRatio > overlapDiffRatio * 0.5) {
    return undefined;
  }
  // The same rows must differ without the move. Otherwise the match is blank space that looks
  // the same at any offset, and nothing moved.
  const unmovedRows = Math.min(comparedRows, overlapHeight - baseStart);
  if (unmovedRows > 0) {
    const unmovedDiffRatio = countDiff(baseStart, unmovedRows) / (comparedWidth * unmovedRows);
    if (alignedDiffRatio > unmovedDiffRatio * 0.5 || unmovedDiffRatio < SHIFT_MIN_OVERLAP_RATIO) {
      return undefined;
    }
  }

  // For content that moved up, the start is where it now sits in head.
  fromY = deltaY > 0 ? baseStart : baseStart + deltaY;
  return { fromY, deltaY, comparedRows, alignedDiffPixels, alignedDiffRatio };
}

/** Summary of a check whose shared area is equal in every pixel. */
export const NO_PIXEL_DIFFERENCES = 'No pixel differences.';

const formatPercent = (ratio: number) => `${(ratio * 100).toFixed(2)}%`;
const formatCount = (value: number) => value.toLocaleString('en-US');

/**
 * Says in plain words what differs between the two screenshots. The report viewer, the
 * `--json` output and MCP results all show this text, so a person and an agent read the same
 * explanation of a check.
 */
export function describeVisualChange(input: {
  changed: boolean;
  changeReasons: VisualChangeReason[];
  diffPixels: number;
  diffRatio: number;
  regions: DiffRegion[];
  regionCount: number;
  baseWidth: number;
  baseHeight: number;
  headWidth: number;
  headHeight: number;
  minRegionPixels: number;
  verticalShift: VerticalShift | undefined;
  /** Pixels of the shared area that differ at all, counted or not. */
  differentPixels: number;
  colorChanges: ColorChange[];
}): string {
  if (input.diffPixels === 0) {
    const { differentPixels } = input;
    return differentPixels === 0
      ? NO_PIXEL_DIFFERENCES
      : `No counted difference. ${differentPixels === 1 ? '1 pixel differs' : `${formatCount(differentPixels)} pixels differ`} by too little to count as a change.`;
  }
  const amount = `${input.diffPixels === 1 ? '1 pixel differs' : `${formatCount(input.diffPixels)} pixels differ`} (${formatPercent(input.diffRatio)})`;
  if (!input.changed) {
    return `${amount}. Not counted as a visual change: below the ratio and region limits.`;
  }

  const parts: string[] = [];
  const largest = input.regions.reduce<DiffRegion | undefined>(
    (best, region) => (!best || region.pixels > best.pixels ? region : best),
    undefined,
  );
  if (largest) {
    const where = `${formatCount(largest.pixels)} px at x=${largest.x}, y=${largest.y}, ${largest.width}x${largest.height}`;
    parts.push(
      input.regionCount === 1
        ? `1 region changed: ${where}.`
        : `${input.regionCount} regions changed. Largest: ${where}.`,
    );
  }
  const size = (delta: number, more: string, less: string) =>
    delta === 0 ? undefined : `${Math.abs(delta)}px ${delta > 0 ? more : less}`;
  const sizeChange = [
    size(input.headHeight - input.baseHeight, 'taller', 'shorter'),
    size(input.headWidth - input.baseWidth, 'wider', 'narrower'),
  ].filter((text) => text !== undefined);
  if (sizeChange.length > 0) {
    parts.push(`Head is ${sizeChange.join(' and ')} than base.`);
  }
  const shift = input.verticalShift;
  if (shift) {
    parts.push(
      `Content from y=${shift.fromY} moved ${shift.deltaY > 0 ? 'down' : 'up'} by ${Math.abs(shift.deltaY)}px. Moved back, ${formatPercent(shift.alignedDiffRatio)} of it differs.`,
    );
  }
  const [color] = input.colorChanges;
  if (color) {
    parts.push(
      `Main color change: ${color.base} to ${color.head} (${formatCount(color.pixels)} px).`,
    );
  }
  if (!input.changeReasons.includes('ratio')) {
    parts.push(
      `${amount}: under the ratio threshold, counted because ${input.changeReasons.includes('region') ? 'one region' : 'the size change'} covers at least ${input.minRegionPixels} px.`,
    );
  } else {
    parts.push(`${amount}.`);
  }
  return parts.join(' ');
}

/** Equal bytes show the same pixels, so only the size and the masked area are left to report. */
function describeEqualCaptures(
  capture: Buffer,
  ignoreRects: PixelRect[] | undefined,
): ScreenshotComparison {
  const { width, height } = decode('base', () => readPngSize(capture));
  const ignoredPixels = buildIgnoreMask(width, height, ignoreRects)?.pixels ?? 0;
  const dataUrl = pngToDataUrl(capture);
  return {
    baseDataUrl: dataUrl,
    headDataUrl: dataUrl,
    diffDataUrl: pngToDataUrl(encodeDiffMask(undefined, width, height)),
    width,
    height,
    diffPixels: 0,
    diffRatio: 0,
    baseWidth: width,
    baseHeight: height,
    headWidth: width,
    headHeight: height,
    overlapDiffPixels: 0,
    overlapDiffRatio: 0,
    paddingDiffPixels: 0,
    changed: false,
    regions: [],
    regionCount: 0,
    maxRegionPixels: 0,
    ...(ignoredPixels > 0 ? { ignoredPixels } : {}),
    changeReasons: [],
    summary: NO_PIXEL_DIFFERENCES,
  };
}

export function compareScreenshots(
  baseBuffer: Buffer,
  headBuffer: Buffer,
  options: CompareScreenshotsOptions = {},
): ScreenshotComparison {
  if (baseBuffer.equals(headBuffer)) return describeEqualCaptures(baseBuffer, options.ignoreRects);
  const basePng = decode('base', () => PNG.sync.read(baseBuffer));
  const headPng = decode('head', () => PNG.sync.read(headBuffer));

  if (basePng.width <= 0 || basePng.height <= 0 || headPng.width <= 0 || headPng.height <= 0) {
    throw new Error('Screenshot PNG dimensions must be positive.');
  }

  const baseWidth = basePng.width;
  const baseHeight = basePng.height;
  const headWidth = headPng.width;
  const headHeight = headPng.height;
  const width = Math.max(baseWidth, headWidth);
  const height = Math.max(baseHeight, headHeight);
  const overlapWidth = Math.min(baseWidth, headWidth);
  const overlapHeight = Math.min(baseHeight, headHeight);
  const overlapPixels = overlapWidth * overlapHeight;

  const diffData = new Uint8Array(width * height * 4);

  const mask = buildIgnoreMask(width, height, options.ignoreRects);
  const ignoreMask = mask?.data;
  const overlapIgnore = ignoreMask
    ? cropRows(ignoreMask, width, overlapWidth, overlapHeight, 1)
    : undefined;

  // Pixelmatch only sees the area both screenshots cover, so padding never depends on page colors.
  const sharesCanvasRows = overlapWidth === width;
  const overlapDiff = sharesCanvasRows
    ? diffData.subarray(0, overlapPixels * 4)
    : new Uint8Array(overlapPixels * 4);

  const visualThreshold = options.visualThreshold ?? DEFAULT_VISUAL_THRESHOLD;
  const minRegionPixels = options.minRegionPixels ?? DEFAULT_VISUAL_MIN_REGION_PIXELS;

  const baseRows = cropRows(basePng.data, baseWidth, overlapWidth, overlapHeight, 4);
  const headRows = cropRows(headPng.data, headWidth, overlapWidth, overlapHeight, 4);
  const clearDiffPixels = pixelmatch(baseRows, headRows, overlapDiff, overlapWidth, overlapHeight, {
    threshold: PIXELMATCH_THRESHOLD,
    includeAA: false,
    diffMask: true,
    diffColor: DIFF_MASK_COLOR,
    ...(overlapIgnore ? { ignoreMask: overlapIgnore } : {}),
  });
  const colors = markColorChanges(baseRows, headRows, overlapDiff, {
    width: overlapWidth,
    height: overlapHeight,
    // A limit of 0 turns the size rules off, and this rule with them.
    minPixels: minRegionPixels > 0 ? minRegionPixels : Infinity,
    maskColor: DIFF_MASK_COLOR,
    ignoreMask: overlapIgnore,
  });
  const overlapDiffPixels = clearDiffPixels + colors.addedPixels;

  if (!sharesCanvasRows && overlapDiffPixels > 0) {
    const rowBytes = overlapWidth * 4;
    for (let y = 0; y < overlapHeight; y += 1) {
      diffData.set(overlapDiff.subarray(y * rowBytes, (y + 1) * rowBytes), y * width * 4);
    }
  }

  // Padding is the area covered by exactly one screenshot. It is counted by geometry.
  let paddingDiffPixels = 0;
  if (baseWidth !== headWidth || baseHeight !== headHeight) {
    for (let y = 0; y < height; y += 1) {
      const baseEnd = y < baseHeight ? baseWidth : 0;
      const headEnd = y < headHeight ? headWidth : 0;
      const from = Math.min(baseEnd, headEnd);
      const to = Math.max(baseEnd, headEnd);
      for (let x = from; x < to; x += 1) {
        if (ignoreMask && ignoreMask[y * width + x]) {
          continue;
        }
        const offset = (y * width + x) * 4;
        diffData[offset] = DIFF_PADDING_COLOR[0];
        diffData[offset + 1] = DIFF_PADDING_COLOR[1];
        diffData[offset + 2] = DIFF_PADDING_COLOR[2];
        diffData[offset + 3] = DIFF_PADDING_ALPHA;
        paddingDiffPixels += 1;
      }
    }
  }

  const ignoredPixels = mask?.pixels ?? 0;
  let ignoredOverlapPixels = ignoredPixels;
  if (overlapIgnore && overlapPixels !== width * height) {
    ignoredOverlapPixels = 0;
    for (let i = 0; i < overlapIgnore.length; i += 1) {
      ignoredOverlapPixels += overlapIgnore[i] ?? 0;
    }
  }

  // Masked pixels are not compared, so they are not part of the ratios either. Otherwise a mask
  // over most of the page would dilute a change in the rest of it below the threshold.
  const diffPixels = overlapDiffPixels + paddingDiffPixels;
  const comparedPixels = width * height - ignoredPixels;
  const diffRatio = comparedPixels > 0 ? diffPixels / comparedPixels : 0;
  const comparedOverlapPixels = overlapPixels - ignoredOverlapPixels;
  const overlapDiffRatio =
    comparedOverlapPixels > 0 ? overlapDiffPixels / comparedOverlapPixels : 0;

  const { regions, regionCount, maxRegionPixels, maxDenseRegionPixels } =
    overlapDiffPixels > 0
      ? findDiffRegions(
          diffData,
          width,
          height,
          MAX_DIFF_REGIONS,
          // A limit below the tile minimum still has to be reachable.
          Math.max(1, Math.min(REGION_DENSE_TILE_MIN_PIXELS, minRegionPixels)),
        )
      : { regions: [], regionCount: 0, maxRegionPixels: 0, maxDenseRegionPixels: 0 };

  // The region rule only counts dense regions: stray anti-aliasing pixels spread over many
  // tiles add up to a large count without being a visible change. A limit of 0 disables it.
  const changeReasons: VisualChangeReason[] = [];
  if (diffRatio > visualThreshold) {
    changeReasons.push('ratio');
  }
  if (minRegionPixels > 0 && maxDenseRegionPixels >= minRegionPixels) {
    changeReasons.push('region');
  }
  if (minRegionPixels > 0 && paddingDiffPixels >= minRegionPixels) {
    changeReasons.push('size');
  }
  const changed = changeReasons.length > 0;

  // The shift check measures the moved rows with pixelmatch alone, so it gets that ratio.
  const verticalShift =
    clearDiffPixels > 0
      ? detectVerticalShift(
          basePng,
          headPng,
          clearDiffPixels / comparedOverlapPixels,
          options.ignoreRects,
        )
      : undefined;

  return {
    baseDataUrl: pngToDataUrl(baseBuffer),
    headDataUrl: pngToDataUrl(headBuffer),
    diffDataUrl: pngToDataUrl(encodeDiffMask(diffData, width, height)),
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
    changed,
    regions,
    regionCount,
    maxRegionPixels,
    ...(ignoredPixels > 0 ? { ignoredPixels } : {}),
    ...(verticalShift ? { verticalShift } : {}),
    ...(colors.colorChanges.length > 0 ? { colorChanges: colors.colorChanges } : {}),
    changeReasons,
    summary: describeVisualChange({
      changed,
      changeReasons,
      diffPixels,
      diffRatio,
      regions,
      regionCount,
      baseWidth,
      baseHeight,
      headWidth,
      headHeight,
      minRegionPixels,
      verticalShift,
      differentPixels: colors.differentPixels,
      colorChanges: colors.colorChanges,
    }),
  };
}

/**
 * Compares two captures of the same page taken a moment apart. Content that still moves
 * (an animated image, a canvas drawing, a late widget) makes every comparison differ, so the
 * caller reports where it is.
 */
export function describeCaptureDrift(
  first: Buffer,
  second: Buffer,
  gapMs: number,
): string | undefined {
  if (first.equals(second)) {
    return undefined;
  }
  const a = PNG.sync.read(first);
  const b = PNG.sync.read(second);
  if (a.width !== b.width || a.height !== b.height) {
    return `The page changed size between two captures ${gapMs} ms apart (${a.width}x${a.height}, then ${b.width}x${b.height}). Content is still loading or moving, so this check can differ from run to run.`;
  }
  let left = a.width;
  let top = a.height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < a.height; y += 1) {
    for (let x = 0; x < a.width; x += 1) {
      const offset = (y * a.width + x) * 4;
      if (a.data[offset + 3] === 0 && b.data[offset + 3] === 0) continue;
      if (
        a.data[offset] !== b.data[offset] ||
        a.data[offset + 1] !== b.data[offset + 1] ||
        a.data[offset + 2] !== b.data[offset + 2] ||
        a.data[offset + 3] !== b.data[offset + 3]
      ) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }
  if (right < 0) {
    return undefined;
  }
  return `Content changed between two captures ${gapMs} ms apart at x=${left}, y=${top}, ${right - left + 1}x${bottom - top + 1}. An animated image, a canvas drawing or a late widget is still moving there: cover it with --mask.`;
}

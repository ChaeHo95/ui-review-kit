import type { ColorChange } from './types.js';

/**
 * Smallest color distance that counts, on the OKLab scale that pixelmatch uses. It equals about
 * one unit of CIELAB, which is close to the smallest step a person can see.
 */
const MIN_COLOR_DISTANCE = 0.01;
/** One or two levels in a channel come from rounding. OKLab overstates them next to black. */
const MIN_CHANNEL_STEP = 3;
/** Moved content swaps two colors both ways. A recolor has almost no pixels in reverse. */
const MAX_REVERSE_SHARE = 0.1;
const MAX_COLOR_CHANGES = 5;
/** Where most of the different pixels in a square of this size are recolored, the rest count too. */
const FILL_TILE_SIZE = 16;

type Rgb = readonly [number, number, number];

const toLinear = (level: number): number => {
  const value = level / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

/** OKLab with the lightness correction that pixelmatch applies to dark colors. */
function toOklab([red, green, blue]: Rgb): Rgb {
  const r = toLinear(red);
  const g = toLinear(green);
  const b = toLinear(blue);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const scale = 1.206 / 1.03;
  const x = scale * lightness - 0.206;
  return [
    0.5 * (x + Math.sqrt(x * x + 0.12 * scale * lightness)),
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Distance between two sRGB colors, from 0 to 1 for black and white. */
export function colorDistance(base: Rgb, head: Rgb): number {
  const [l1, a1, b1] = toOklab(base);
  const [l2, a2, b2] = toOklab(head);
  return Math.abs(l1 - l2) + Math.hypot(a1 - a2, b1 - b2);
}

const toRgb = (word: number): Rgb => [word & 255, (word >>> 8) & 255, (word >>> 16) & 255];

const toHex = (color: Rgb): string =>
  `#${color.map((level) => level.toString(16).padStart(2, '0')).join('')}`;

function isVisibleStep(base: Rgb, head: Rgb): boolean {
  const step = Math.max(...base.map((level, i) => Math.abs(level - (head[i] ?? 0))));
  return step >= MIN_CHANNEL_STEP && colorDistance(base, head) > MIN_COLOR_DISTANCE;
}

/** Views tightly packed RGBA bytes as one number per pixel. A copy realigns odd offsets. */
function toWords(data: Uint8Array, pixels: number): Uint32Array {
  const bytes = data.byteOffset % 4 === 0 ? data : new Uint8Array(data);
  return new Uint32Array(bytes.buffer, bytes.byteOffset, pixels);
}

const OPAQUE = 0xff000000 | 0;
const COLORS = 0x1000000;
type Pair = { base: number; head: number; pixels: number };

const pairKey = (from: number, to: number) => (from & 0xffffff) * COLORS + (to & 0xffffff);

/**
 * Visits each horizontal run of pixels that differ and share one pair of colors. Areas of one
 * color form long runs, so the callers work per run and not per pixel.
 */
function forEachRun(
  base: Uint32Array,
  head: Uint32Array,
  width: number,
  ignoreMask: Uint8Array | undefined,
  visit: (start: number, end: number, from: number, to: number) => void,
): void {
  const total = base.length;
  let i = 0;
  while (i < total) {
    const from = base[i] ?? 0;
    const to = head[i] ?? 0;
    if (from === to || ignoreMask?.[i]) {
      i += 1;
      continue;
    }
    const start = i;
    const rowEnd = (Math.floor(i / width) + 1) * width;
    i += 1;
    while (i < rowEnd && base[i] === from && head[i] === to && !ignoreMask?.[i]) i += 1;
    visit(start, i, from, to);
  }
}

/**
 * Tells for each tile whether most of its different pixels are recolored, or most of those in the
 * square of three by three tiles around it. A gradient has tiles where hardly a color repeats, and
 * judged alone they would stay as square gaps in the marked area.
 */
function mostlyRecolored(
  recolored: Uint16Array,
  different: Uint16Array,
  tilesX: number,
): Uint8Array {
  const result = new Uint8Array(recolored.length);
  const tilesY = recolored.length / tilesX;
  for (let y = 0; y < tilesY; y += 1) {
    for (let x = 0; x < tilesX; x += 1) {
      const tile = y * tilesX + x;
      let repeated = 0;
      let total = 0;
      for (let row = Math.max(0, y - 1); row <= Math.min(tilesY - 1, y + 1); row += 1) {
        for (let column = Math.max(0, x - 1); column <= Math.min(tilesX - 1, x + 1); column += 1) {
          repeated += recolored[row * tilesX + column] ?? 0;
          total += different[row * tilesX + column] ?? 0;
        }
      }
      const alone = (recolored[tile] ?? 0) * 2 > (different[tile] ?? 0);
      result[tile] = alone || repeated * 2 > total ? 1 : 0;
    }
  }
  return result;
}

/**
 * Finds areas where one color turned into another, however faint the step is.
 *
 * pixelmatch judges each pixel on its own and passes a small step, so a page background from
 * white to gray counts as equal. A recolored area repeats one pair of colors over many
 * neighboring pixels. Noise does not: a photo that was encoded again, or text that moved by part
 * of a pixel, spreads over many different pairs. A pair therefore counts once `minPixels` pixels
 * share it with a neighbor.
 *
 * Marks the pixels in `mask` that pixelmatch passed over. A gradient or the edge of a letter on a
 * recolored surface has colors too rare to repeat. Such pixels count where most of the
 * differences around them do, so an area is marked as a whole and without gaps.
 */
export function markColorChanges(
  baseData: Uint8Array,
  headData: Uint8Array,
  mask: Uint8Array,
  options: {
    width: number;
    height: number;
    minPixels: number;
    maskColor: Rgb;
    ignoreMask: Uint8Array | undefined;
  },
): {
  /** Pixels that differ at all, outside ignored areas. */
  differentPixels: number;
  addedPixels: number;
  colorChanges: ColorChange[];
} {
  const { width, height, minPixels, maskColor, ignoreMask } = options;
  const base = toWords(baseData, width * height);
  const head = toWords(headData, width * height);

  const pairs = new Map<number, Pair>();
  let differentPixels = 0;
  forEachRun(base, head, width, ignoreMask, (start, end, from, to) => {
    differentPixels += end - start;
    if ((from & to & OPAQUE) !== OPAQUE) return;
    const above = start - width;
    const below = start + width;
    const hasNeighbor =
      end - start > 1 ||
      (base[above] === from && head[above] === to) ||
      (base[below] === from && head[below] === to);
    if (!hasNeighbor) return;
    const key = pairKey(from, to);
    const pair = pairs.get(key);
    if (pair) pair.pixels += end - start;
    else pairs.set(key, { base: from, head: to, pixels: end - start });
  });

  for (const [key, pair] of pairs) {
    if (pair.pixels < minPixels || !isVisibleStep(toRgb(pair.base), toRgb(pair.head)))
      pairs.delete(key);
    else pair.pixels = 0;
  }
  if (pairs.size === 0) return { differentPixels, addedPixels: 0, colorChanges: [] };

  const [red, green, blue] = maskColor;
  const tilesX = Math.ceil(width / FILL_TILE_SIZE);
  const recolored = new Uint16Array(tilesX * Math.ceil(height / FILL_TILE_SIZE));
  const different = new Uint16Array(recolored.length);
  let addedPixels = 0;
  /** Splits a run at the tile borders and counts the pixels of the parts that `accept` takes. */
  const countRun = (
    start: number,
    end: number,
    accept: (tile: number, size: number) => boolean,
  ) => {
    const y = Math.floor(start / width);
    const rowStart = y * width;
    const tileRow = Math.floor(y / FILL_TILE_SIZE) * tilesX;
    for (let from = start; from < end;) {
      const column = Math.floor((from - rowStart) / FILL_TILE_SIZE);
      const to = Math.min(end, rowStart + (column + 1) * FILL_TILE_SIZE);
      if (accept(tileRow + column, to - from)) {
        for (let offset = from * 4; offset < to * 4; offset += 4) {
          if (mask[offset + 3] === 255) continue;
          mask[offset] = red;
          mask[offset + 1] = green;
          mask[offset + 2] = blue;
          mask[offset + 3] = 255;
          addedPixels += 1;
        }
      }
      from = to;
    }
  };

  let repeatedPixels = 0;
  forEachRun(base, head, width, ignoreMask, (start, end, from, to) => {
    const pair = pairs.get(pairKey(from, to));
    if (!pair) return;
    pair.pixels += end - start;
    repeatedPixels += end - start;
    countRun(start, end, (tile, size) => {
      recolored[tile] = (recolored[tile] ?? 0) + size;
      return true;
    });
  });
  if (repeatedPixels < differentPixels) {
    forEachRun(base, head, width, ignoreMask, (start, end) => {
      countRun(start, end, (tile, size) => {
        different[tile] = (different[tile] ?? 0) + size;
        return false;
      });
    });
    const isRecolored = mostlyRecolored(recolored, different, tilesX);
    forEachRun(base, head, width, ignoreMask, (start, end) => {
      countRun(start, end, (tile) => isRecolored[tile] === 1);
    });
  }

  const reversePixels = (pair: Pair) => pairs.get(pairKey(pair.head, pair.base))?.pixels ?? 0;
  const colorChanges = [...pairs.values()]
    .filter((pair) => reversePixels(pair) <= pair.pixels * MAX_REVERSE_SHARE)
    .sort((a, b) => b.pixels - a.pixels)
    .slice(0, MAX_COLOR_CHANGES)
    .map((pair) => ({
      base: toHex(toRgb(pair.base)),
      head: toHex(toRgb(pair.head)),
      pixels: pair.pixels,
    }));
  return { differentPixels, addedPixels, colorChanges };
}

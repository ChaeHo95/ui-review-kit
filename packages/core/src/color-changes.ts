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
/** A recolored area ends where both of its colors end. Next to moved content they go on. */
const MAX_OPEN_SHARE = 0.1;
/** With fewer repeated pairs than this around it, a pair repeats by chance, as in a photo. */
const MIN_REPEATED_SHARE = 0.1;
/** Lines and letters have almost no pixels with the same change on all four sides. */
const MIN_INSIDE_SHARE = 0.3;
const MAX_COLOR_CHANGES = 5;
/** Side of the squares in which the differences of an area are looked at together. */
const TILE_SIZE = 16;
/** More pairs than this only come from noise. Dropping the rare ones keeps the memory small. */
const MAX_PAIRS = 2 ** 20;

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

type Screenshots = {
  base: Uint32Array;
  head: Uint32Array;
  width: number;
  ignoreMask: Uint8Array | undefined;
};

/** One color that turned into another, and how the pixels with this change lie. */
type Pair = {
  base: number;
  head: number;
  pixels: number;
  /** Pixels with the same change on all four sides. */
  inside: number;
  /** Sides on which the change ends, and those of them on which one of the two colors goes on. */
  sides: number;
  openSides: number;
  /** Sum over the pixels: the share of repeated pairs among the differences around each. */
  repeatedAround: number;
};

const pairKey = (from: number, to: number) => (from & 0xffffff) * COLORS + (to & 0xffffff);

/** Runs of pixels with their pairs. As objects, those of a fine pattern would fill the memory. */
class RunList {
  private readonly pairs: Pair[] = [];
  private bounds = new Uint32Array(2048);

  add(pair: Pair, start: number, end: number): void {
    const at = this.pairs.push(pair) * 2 - 2;
    if (at === this.bounds.length) {
      const larger = new Uint32Array(at * 2);
      larger.set(this.bounds);
      this.bounds = larger;
    }
    this.bounds[at] = start;
    this.bounds[at + 1] = end;
  }

  forEach(visit: (pair: Pair, start: number, end: number) => void): void {
    this.pairs.forEach((pair, i) => {
      visit(pair, this.bounds[i * 2] ?? 0, this.bounds[i * 2 + 1] ?? 0);
    });
  }
}

/** Differences per square of the page. */
class Tiles {
  private readonly width: number;
  private readonly columns: number;
  private readonly rows: number;
  private readonly different: Uint16Array;
  /** Sums of the three channels of the pixels that differ, first of base and then of head. */
  private readonly colors: Uint32Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.columns = Math.ceil(width / TILE_SIZE);
    this.rows = Math.ceil(height / TILE_SIZE);
    this.different = new Uint16Array(this.columns * this.rows);
    this.colors = new Uint32Array(this.different.length * 6);
  }

  counter(): Uint16Array {
    return new Uint16Array(this.different.length);
  }

  /** Splits a run at the borders of the tiles. */
  split(start: number, end: number, visit: (tile: number, from: number, to: number) => void): void {
    const y = Math.floor(start / this.width);
    const rowStart = y * this.width;
    const tileRow = Math.floor(y / TILE_SIZE) * this.columns;
    for (let from = start; from < end;) {
      const column = Math.floor((from - rowStart) / TILE_SIZE);
      const to = Math.min(end, rowStart + (column + 1) * TILE_SIZE);
      visit(tileRow + column, from, to);
      from = to;
    }
  }

  add(tile: number, pixels: number, from: number, to: number): void {
    this.different[tile] = (this.different[tile] ?? 0) + pixels;
    for (let channel = 0; channel < 3; channel += 1) {
      const at = tile * 6 + channel;
      this.colors[at] = (this.colors[at] ?? 0) + ((from >>> (channel * 8)) & 255) * pixels;
      this.colors[at + 3] = (this.colors[at + 3] ?? 0) + ((to >>> (channel * 8)) & 255) * pixels;
    }
  }

  /** Share of `counted` among the differences in each square of three by three tiles. */
  sharesAround(counted: Uint16Array): Float32Array {
    const { columns, rows, different } = this;
    return Float32Array.from(counted, (_, tile) => {
      const x = tile % columns;
      const y = Math.floor(tile / columns);
      let some = 0;
      let all = 0;
      for (let row = Math.max(0, y - 1); row <= Math.min(rows - 1, y + 1); row += 1) {
        for (let column = Math.max(0, x - 1); column <= Math.min(columns - 1, x + 1); column += 1) {
          some += counted[row * columns + column] ?? 0;
          all += different[row * columns + column] ?? 0;
        }
      }
      return all === 0 ? 0 : some / all;
    });
  }

  /** Whether the pixels that differ have another color on average. Noise and moves cancel out. */
  hasVisibleStep(tile: number): boolean {
    const pixels = this.different[tile] ?? 0;
    if (pixels === 0) return false;
    const mean = (first: number): Rgb => [
      (this.colors[first] ?? 0) / pixels,
      (this.colors[first + 1] ?? 0) / pixels,
      (this.colors[first + 2] ?? 0) / pixels,
    ];
    return isVisibleStep(mean(tile * 6), mean(tile * 6 + 3));
  }
}

/**
 * Visits each horizontal run of pixels that differ and share one pair of colors. Areas of one
 * color form long runs, so the callers work per run and not per pixel.
 */
function forEachRun(
  { base, head, width, ignoreMask }: Screenshots,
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

/** Drops the pairs with the fewest pixels until half of the room is free. */
function dropRarePairs(pairs: Map<number, Pair>, minPixels: number): void {
  for (let floor = minPixels; pairs.size > MAX_PAIRS / 2; floor *= 2) {
    for (const [key, pair] of pairs) if (pair.pixels < floor) pairs.delete(key);
  }
}

/** Finds the visible color steps that at least `minPixels` pixels share with a neighbor. */
function findRepeatedPairs(
  screenshots: Screenshots,
  minPixels: number,
): { differentPixels: number; pairs: Map<number, Pair> } {
  const { base, head, width } = screenshots;
  const pairs = new Map<number, Pair>();
  let differentPixels = 0;
  forEachRun(screenshots, (start, end, from, to) => {
    const pixels = end - start;
    differentPixels += pixels;
    if ((from & to & OPAQUE) !== OPAQUE) return;
    const above = start - width;
    const below = start + width;
    const hasNeighbor =
      pixels > 1 ||
      (base[above] === from && head[above] === to) ||
      (base[below] === from && head[below] === to);
    if (!hasNeighbor) return;
    const key = pairKey(from, to);
    const known = pairs.get(key);
    if (known) {
      known.pixels += pixels;
      return;
    }
    if (pairs.size >= MAX_PAIRS) dropRarePairs(pairs, minPixels);
    const shape = { inside: 0, sides: 0, openSides: 0, repeatedAround: 0 };
    pairs.set(key, { base: from, head: to, pixels, ...shape });
  });
  for (const [key, pair] of pairs) {
    if (pair.pixels < minPixels || !isVisibleStep(toRgb(pair.base), toRgb(pair.head)))
      pairs.delete(key);
    else pair.pixels = 0;
  }
  return { differentPixels, pairs };
}

/** Adds the pixels of a run to its pair, and what lies on their sides. */
function measureRun(screenshots: Screenshots, pair: Pair, start: number, end: number): void {
  const { base, head, width, ignoreMask } = screenshots;
  const { base: from, head: to } = pair;
  const isSame = (pixel: number) => base[pixel] === from && head[pixel] === to;
  const addSide = (pixel: number) => {
    if (pixel < 0 || pixel >= base.length || ignoreMask?.[pixel]) return;
    pair.sides += 1;
    if (base[pixel] === from || head[pixel] === to) pair.openSides += 1;
  };
  pair.pixels += end - start;
  if (start % width > 0) addSide(start - 1);
  if (end % width > 0) addSide(end);
  for (let i = start; i < end; i += 1) {
    const sameAbove = isSame(i - width);
    const sameBelow = isSame(i + width);
    if (sameAbove && sameBelow && i > start && i < end - 1) pair.inside += 1;
    if (!sameAbove) addSide(i - width);
    if (!sameBelow) addSide(i + width);
  }
}

/** Tells pairs that repeat by chance, moved content and recolored areas apart. */
function judgePairs(pairs: Map<number, Pair>): {
  /** Pairs whose pixels count as changed, however faint their step is. */
  counted: Set<Pair>;
  /** Those of them that name a recolor, largest first. */
  recolored: Pair[];
} {
  const keepsOutline = (pair: Pair) => pair.openSides <= pair.sides * MAX_OPEN_SHARE;
  const isAmongRepeated = (pair: Pair) => pair.repeatedAround * 2 > pair.pixels;
  const isArea = (pair: Pair) => pair.inside >= pair.pixels * MIN_INSIDE_SHARE;
  const isOneWay = (pair: Pair) => {
    const reverse = pairs.get(pairKey(pair.head, pair.base));
    return (reverse?.pixels ?? 0) <= pair.pixels * MAX_REVERSE_SHARE;
  };
  // One sign is enough for an area. Moved letters have edges that repeat too, so lines need both.
  const isRecolor = (pair: Pair) =>
    isArea(pair)
      ? keepsOutline(pair) || isOneWay(pair)
      : isOneWay(pair) && (keepsOutline(pair) || isAmongRepeated(pair));

  const known = [...pairs.values()]
    .filter((pair) => pair.repeatedAround >= pair.pixels * MIN_REPEATED_SHARE)
    .sort((a, b) => b.pixels - a.pixels);
  const counted = known.filter((pair) => isAmongRepeated(pair) || keepsOutline(pair));
  // Where the largest change is moved content, lines are the edges of letters.
  const [largest] = known;
  const hasMoved = largest !== undefined && !isRecolor(largest);
  const recolored = counted.filter((pair) => isRecolor(pair) && (isArea(pair) || !hasMoved));
  return { counted: new Set(counted), recolored };
}

/**
 * Finds areas where one color turned into another, however faint the step is.
 *
 * pixelmatch judges each pixel on its own and passes a small step, so a page background from
 * white to gray counts as equal. A recolored area repeats one pair of colors over many
 * neighboring pixels, so a pair is looked at once `minPixels` pixels share it with a neighbor.
 *
 * In a photo that was encoded again some pairs repeat as well, by chance and between thousands of
 * others. A pair therefore counts where most differences around it repeat. Letters have many edge
 * colors that do not, so less is enough for a pair that keeps its outline: the change ends where
 * the two colors end, on both sides of the comparison.
 *
 * Marks the pixels in `mask` that pixelmatch passed over. A gradient and the edge of a letter have
 * colors too rare to repeat. Next to a recolored area they count where the color of the whole tile
 * changed on average, so an area is marked without gaps.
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
  const screenshots: Screenshots = {
    base: toWords(baseData, width * height),
    head: toWords(headData, width * height),
    width,
    ignoreMask,
  };
  const { differentPixels, pairs } = findRepeatedPairs(screenshots, minPixels);
  if (pairs.size === 0) return { differentPixels, addedPixels: 0, colorChanges: [] };

  const tiles = new Tiles(width, height);
  const repeated = tiles.counter();
  const runs = new RunList();
  forEachRun(screenshots, (start, end, from, to) => {
    const pair = pairs.get(pairKey(from, to));
    tiles.split(start, end, (tile, partStart, partEnd) => {
      tiles.add(tile, partEnd - partStart, from, to);
      if (pair) repeated[tile] = (repeated[tile] ?? 0) + partEnd - partStart;
    });
    if (!pair) return;
    measureRun(screenshots, pair, start, end);
    runs.add(pair, start, end);
  });
  const shares = tiles.sharesAround(repeated);
  runs.forEach((pair, start, end) => {
    tiles.split(start, end, (tile, partStart, partEnd) => {
      pair.repeatedAround += (shares[tile] ?? 0) * (partEnd - partStart);
    });
  });
  const { counted, recolored } = judgePairs(pairs);

  const [red, green, blue] = maskColor;
  let addedPixels = 0;
  const mark = (start: number, end: number) => {
    for (let offset = start * 4; offset < end * 4; offset += 4) {
      if (mask[offset + 3] === 255) continue;
      mask[offset] = red;
      mask[offset + 1] = green;
      mask[offset + 2] = blue;
      mask[offset + 3] = 255;
      addedPixels += 1;
    }
  };
  const named = new Set(recolored);
  const recoloredPixels = tiles.counter();
  runs.forEach((pair, start, end) => {
    if (!counted.has(pair)) return;
    mark(start, end);
    if (!named.has(pair)) return;
    tiles.split(start, end, (tile, partStart, partEnd) => {
      recoloredPixels[tile] = (recoloredPixels[tile] ?? 0) + partEnd - partStart;
    });
  });
  if (recolored.length > 0) {
    const isFilled = tiles
      .sharesAround(recoloredPixels)
      .map((share, tile) => (share > 0 && tiles.hasVisibleStep(tile) ? 1 : 0));
    forEachRun(screenshots, (start, end) => {
      tiles.split(start, end, (tile, partStart, partEnd) => {
        if (isFilled[tile]) mark(partStart, partEnd);
      });
    });
  }

  const colorChanges = recolored.slice(0, MAX_COLOR_CHANGES).map((pair) => ({
    base: toHex(toRgb(pair.base)),
    head: toHex(toRgb(pair.head)),
    pixels: pair.pixels,
  }));
  return { differentPixels, addedPixels, colorChanges };
}

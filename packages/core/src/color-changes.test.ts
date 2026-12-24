import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { colorDistance, markColorChanges } from './color-changes.js';
import { compareScreenshots } from './visual-diff.js';

type Rgb = [number, number, number];
type Paint = (x: number, y: number) => Rgb;

const WHITE: Rgb = [255, 255, 255];
const GRAY_200: Rgb = [229, 231, 235];
const GRAY_300: Rgb = [209, 213, 219];

// The default encoder settings take longer than the comparison on large test images.
const FAST_PNG = { filterType: 0, deflateLevel: 1 } as const;

function png(width: number, height: number, paint: Paint): Buffer {
  const image = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      image.data.set([...paint(x, y), 255], (width * y + x) * 4);
    }
  }
  return PNG.sync.write(image, FAST_PNG);
}

const flat = (color: Rgb, width = 300, height = 300) => png(width, height, () => color);

/** Same numbers on every run, so a failure can be repeated. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

describe('faint color changes', () => {
  it('counts a page background that no single pixel would report', () => {
    const result = compareScreenshots(flat(WHITE), flat([243, 244, 246]));
    expect(result).toMatchObject({
      diffPixels: 90000,
      diffRatio: 1,
      changed: true,
      changeReasons: ['ratio', 'region'],
      regionCount: 1,
      regions: [{ x: 0, y: 0, width: 300, height: 300, pixels: 90000 }],
      colorChanges: [{ base: '#ffffff', head: '#f3f4f6', pixels: 90000 }],
    });
    expect(result.summary).toContain('Main color change: #ffffff to #f3f4f6 (90,000 px).');
  });

  it('counts a thin border that changes by one step and marks where it is', () => {
    const border =
      (color: Rgb): Paint =>
      (x, y) =>
        y === 700 && x >= 100 && x < 500 ? color : WHITE;
    const result = compareScreenshots(
      png(1440, 1200, border(GRAY_200)),
      png(1440, 1200, border(GRAY_300)),
    );
    expect(result.changeReasons).toEqual(['region']);
    expect(result.regions).toEqual([{ x: 100, y: 700, width: 400, height: 1, pixels: 400 }]);
    expect(result.colorChanges).toEqual([{ base: '#e5e7eb', head: '#d1d5db', pixels: 400 }]);
  });

  it('marks the right place when the two screenshots differ in width', () => {
    const block =
      (color: Rgb): Paint =>
      (x, y) =>
        x >= 40 && x < 80 && y >= 64 && y < 96 ? color : WHITE;
    const result = compareScreenshots(
      png(200, 200, block(GRAY_200)),
      png(260, 200, block(GRAY_300)),
    );
    expect(result.regions).toEqual([{ x: 40, y: 64, width: 40, height: 32, pixels: 1280 }]);
    expect(result.overlapDiffPixels).toBe(1280);
  });

  it.each<[string, Rgb, Rgb]>([
    ['one level on white', WHITE, [254, 255, 254]],
    ['two levels on a light gray', [243, 244, 246], [241, 242, 244]],
    ['one level next to black', [0, 0, 0], [1, 1, 1]],
    ['two levels next to black', [0, 0, 0], [2, 2, 2]],
  ])('leaves rounding alone: %s', (_name, base, head) => {
    const result = compareScreenshots(flat(base), flat(head));
    expect(result).toMatchObject({ diffPixels: 0, changed: false, changeReasons: [] });
    expect(result.colorChanges).toBeUndefined();
    // The files differ, so the text must not say that they are equal.
    expect(result.summary).toBe(
      'No counted difference. 90,000 pixels differ by too little to count as a change.',
    );
  });

  it('leaves the noise of a photo that was encoded again alone', () => {
    const random = seededRandom(7);
    const photo: Paint = (x, y) => [
      Math.round(60 + (x * 120) / 300),
      Math.round(90 + (y * 100) / 300),
      Math.round(150 + ((x + y) * 60) / 600),
    ];
    const noisy: Paint = (x, y) => {
      const step = Math.round((random() - 0.5) * 14);
      const [r, g, b] = photo(x, y);
      return [r + step, g + step, b - step];
    };
    const result = compareScreenshots(png(300, 300, photo), png(300, 300, noisy));
    expect(result).toMatchObject({ diffPixels: 0, changed: false });
  });

  it.each<[string, number, number]>([
    ['between many others', 40, 40],
    ['next to pixels of the same color that changed in another way', 8, 3],
  ])('leaves a photo alone in which a faint step repeats: %s', (_name, period, reach) => {
    const random = seededRandom(11);
    const own = Array.from(
      { length: 90000 },
      () => [0, 1, 2].map(() => 60 + Math.floor(random() * 120)) as Rgb,
    );
    // Two neighbors in every `period` pixels repeat. `reach` adds pixels with the same base color.
    const photo = (x: number, y: number): Rgb => {
      const at = (x + y * 7) % period;
      return at < 2 || (at < reach && period === 8) ? [89, 130, 162] : (own[y * 300 + x] ?? WHITE);
    };
    const savedAgain: Paint = (x, y) => {
      const [r, g, b] = photo(x, y);
      if ((x + y * 7) % period < 2) return [89, 127, 163];
      return [r + 3 + Math.floor(random() * 3), g - 3, b + Math.floor(random() * 3)];
    };
    const result = compareScreenshots(png(300, 300, photo), png(300, 300, savedAgain));
    expect(result).toMatchObject({ diffPixels: 0, changed: false });
    expect(result.colorChanges).toBeUndefined();
  });

  it('counts a faint step in the color of a text although its edges have many colors', () => {
    const random = seededRandom(5);
    const edges = Array.from({ length: 6000 }, () => 180 + Math.floor(random() * 70));
    const label =
      (color: Rgb, shift: number): Paint =>
      (x, y) => {
        if (x >= 200 || y >= 30) return WHITE;
        const column = x % 8;
        if (column < 2) return WHITE;
        if (column === 4 || column === 5) return color;
        const edge = edges[y * 200 + x] ?? 0;
        return [edge + shift, edge, 255 - (edge % 32) - column];
      };
    const result = compareScreenshots(
      png(300, 300, label([107, 114, 128], 0)),
      png(300, 300, label([100, 107, 121], 1)),
    );
    expect(result.colorChanges).toEqual([{ base: '#6b7280', head: '#646b79', pixels: 1500 }]);
    expect(result).toMatchObject({ diffPixels: 1500, changed: true });
  });

  /** Strokes with soft edges, as in text. Two of eight rows have an edge color of their own. */
  const strokes =
    (left: number, edge: Rgb): Paint =>
    (x, y) => {
      const column = (x - left + 8) % 8;
      if (column === 5 || column === 6) return [31, 41, 55];
      if (column === 4 && y % 8 < 2) return edge;
      return column === 4 || column === 7 ? [143, 148, 155] : WHITE;
    };

  it('names the recolored button on a page where the text moved', () => {
    const page =
      (left: number, edge: Rgb, button: Rgb): Paint =>
      (x, y) => {
        if (y < 200) return strokes(left, edge)(x, y);
        return x >= 40 && x < 90 && y >= 230 && y < 260 ? button : WHITE;
      };
    const result = compareScreenshots(
      png(300, 300, page(0, [200, 203, 206], [37, 99, 235])),
      png(300, 300, page(1, [144, 149, 156], [220, 38, 38])),
    );
    expect(result.colorChanges).toEqual([{ base: '#2563eb', head: '#dc2626', pixels: 1500 }]);
    expect(result.summary).toContain('Main color change: #2563eb to #dc2626 (1,500 px).');
  });

  it('names no color where text only moved', () => {
    const result = compareScreenshots(
      png(300, 300, strokes(0, [200, 203, 206])),
      png(300, 300, strokes(1, [144, 149, 156])),
    );
    expect(result.changed).toBe(true);
    expect(result.colorChanges).toBeUndefined();
  });

  it('names both colors of a page that was inverted', () => {
    const navy: Rgb = [15, 23, 42];
    const page =
      (header: Rgb, body: Rgb, line: Rgb): Paint =>
      (_x, y) => {
        if (y === 60) return line;
        return y < 60 ? header : body;
      };
    const result = compareScreenshots(
      png(300, 300, page(navy, WHITE, [27, 34, 52])),
      png(300, 300, page(WHITE, navy, [254, 254, 254])),
    );
    expect(result.colorChanges?.slice(0, 2)).toEqual([
      { base: '#ffffff', head: '#0f172a', pixels: 300 * 239 },
      { base: '#0f172a', head: '#ffffff', pixels: 300 * 60 },
    ]);
  });

  it('still finds a recolored area between more pairs of colors than it keeps', () => {
    const width = 2400;
    const noise = (seed: number) => {
      const random = seededRandom(seed);
      const image = new Uint32Array(width * 1000);
      // Two equal pixels side by side, so each pair of colors is one to look at.
      for (let i = 0; i < image.length; i += 2) {
        image.fill(0xff000000 + Math.floor(random() * 0xffffff), i, i + 2);
      }
      return image;
    };
    const [base, head] = [noise(1), noise(2)];
    for (let y = 400; y < 600; y += 1) {
      base.fill(0xffffffff, y * width + 600, y * width + 1200);
      head.fill(0xfffafafa, y * width + 600, y * width + 1200);
    }
    const bytes = (image: Uint32Array) => new Uint8Array(image.buffer);
    const { colorChanges } = markColorChanges(
      bytes(base),
      bytes(head),
      new Uint8Array(base.length * 4),
      { width, height: 1000, minPixels: 100, maskColor: [255, 0, 0], ignoreMask: undefined },
    );
    expect(colorChanges).toEqual([{ base: '#ffffff', head: '#fafafa', pixels: 120000 }]);
  });

  it('names a strong recolor, and never content that only moved', () => {
    const block =
      (left: number, color: Rgb): Paint =>
      (x, y) =>
        x >= left && x < left + 100 && y >= 50 && y < 100 ? color : WHITE;
    const recolored = compareScreenshots(
      png(300, 300, block(40, [37, 99, 235])),
      png(300, 300, block(40, [220, 38, 38])),
    );
    expect(recolored.colorChanges).toEqual([{ base: '#2563eb', head: '#dc2626', pixels: 5000 }]);

    const moved = compareScreenshots(
      png(300, 300, block(40, [37, 99, 235])),
      png(300, 300, block(80, [37, 99, 235])),
    );
    expect(moved.changed).toBe(true);
    expect(moved.colorChanges).toBeUndefined();
    expect(moved.summary).not.toContain('color change');
  });

  it('lists at most five color changes, largest first', () => {
    const rows =
      (offset: number): Paint =>
      (_x, y) => {
        const band = Math.floor(y / 50);
        return [20 + band * 30 + offset, 40, 60];
      };
    const { colorChanges } = compareScreenshots(png(300, 340, rows(0)), png(300, 340, rows(12)));
    expect(colorChanges).toHaveLength(5);
    expect(colorChanges?.map(({ pixels }) => pixels)).toEqual([15000, 15000, 15000, 15000, 15000]);
  });

  it('marks a recolored area as a whole, with its rare colors', () => {
    // Every tenth pixel has a color of its own, like a gradient or the edge of a letter.
    const surface =
      ([r, g, b]: Rgb): Paint =>
      (x, y) => {
        if (x < 32 || x >= 256 || y < 32 || y >= 256) return WHITE;
        const own = (x + y * 3) % 10 === 0 ? (x * 7 + y * 13) % 40 : 0;
        return [r - own, g - own, b];
      };
    const result = compareScreenshots(
      png(300, 300, surface([240, 246, 255])),
      png(300, 300, surface([255, 246, 230])),
    );
    expect(result.diffPixels).toBe(224 * 224);
    expect(result.regions?.[0]).toMatchObject({ x: 32, y: 32, width: 224, height: 224 });
  });

  it('leaves no gap where the colors of a recolored area are rare for a few pixels', () => {
    // Like a gradient: one part of the area has a color of its own in each pixel.
    const rare = (x: number, y: number) => x >= 128 && x < 144 && y >= 128 && y < 144;
    const area =
      (shift: number): Paint =>
      (x, y) =>
        rare(x, y)
          ? [235 + (x % 16) - shift, 235 + (y % 16) - shift, 245]
          : [250 - shift, 250, 250];
    const photo = (seed: number): Paint => {
      const random = seededRandom(seed);
      return () => [0, 1, 2].map(() => 120 + Math.floor(random() * 9)) as Rgb;
    };
    const beside =
      (left: Paint, right: Paint): Paint =>
      (x, y) =>
        x < 196 ? left(x, y) : right(x, y);
    const result = compareScreenshots(
      png(400, 300, beside(area(0), photo(1))),
      png(400, 300, beside(area(6), photo(2))),
    );
    // The photo next to it only has noise, so the mark ends at the border of the area.
    expect(result.diffPixels).toBe(196 * 300);
    expect(result.regions).toEqual([{ x: 0, y: 0, width: 196, height: 300, pixels: 58800 }]);
  });

  it('marks the corner of a gradient, where no color repeats', () => {
    // Diagonal bands of one color that get narrower towards the corner at the lower right.
    const level = (x: number, y: number) => Math.floor(Math.sqrt(2 * (600 - x - y)));
    const gradient =
      (shift: number): Paint =>
      (x, y) => {
        const own = level(x, y);
        // Close to the corner each pixel has a blue level of its own as well.
        const blue = own < 9 ? 200 + ((x * 5 + y * 11) % 50) : 250;
        return [200 + own - shift, 205 + own - shift, blue];
      };
    const result = compareScreenshots(png(300, 300, gradient(0)), png(300, 300, gradient(6)));
    expect(result.diffPixels).toBe(90000);
  });

  it('marks the soft edges of a recolored text together with its letters', () => {
    const random = seededRandom(3);
    const edges = Array.from({ length: 90000 }, () => Math.floor(random() * 90));
    const text =
      (shift: number): Paint =>
      (x, y) => {
        const column = x % 8;
        if (y % 24 > 11 || column < 2) return WHITE;
        if (column === 4 || column === 5) return [107 - shift, 114 - shift, 128 - shift];
        const edge = edges[y * 300 + x] ?? 0;
        return [130 + edge - shift, 135 + edge - shift, 145 + edge - shift];
      };
    const result = compareScreenshots(png(300, 300, text(0)), png(300, 300, text(8)));
    let different = 0;
    for (let y = 0; y < 300; y += 1)
      for (let x = 0; x < 300; x += 1) if (y % 24 <= 11 && x % 8 >= 2) different += 1;
    expect(result.diffPixels).toBe(different);
  });

  it('judges a photo in the same way with and without a recolored area elsewhere', () => {
    const random = seededRandom(9);
    const own = Array.from({ length: 90000 }, () => 60 + Math.floor(random() * 120));
    const page =
      (button: Rgb, darker: number): Paint =>
      (x, y) => {
        if (x < 100 && y < 40) return button;
        const level = own[y * 300 + x] ?? 0;
        return y < 150 ? WHITE : [level - darker, 200 - level - darker, 90 - darker];
      };
    const result = compareScreenshots(
      png(300, 300, page([37, 99, 235], 0)),
      png(300, 300, page([29, 78, 216], 4)),
    );
    expect(result.regions).toEqual([{ x: 0, y: 0, width: 100, height: 40, pixels: 4000 }]);
  });

  it('keeps masked areas out', () => {
    const result = compareScreenshots(flat(WHITE), flat([243, 244, 246]), {
      ignoreRects: [{ x: 0, y: 0, width: 300, height: 299 }],
    });
    expect(result.diffPixels).toBe(300);
    expect(result.colorChanges).toEqual([{ base: '#ffffff', head: '#f3f4f6', pixels: 300 }]);
  });

  it('is off together with the region rule', () => {
    const result = compareScreenshots(flat(WHITE), flat([243, 244, 246]), { minRegionPixels: 0 });
    expect(result).toMatchObject({ diffPixels: 0, changed: false });
  });
});

describe('colorDistance', () => {
  // The rule adds to pixelmatch, so both must judge a pair of colors on the same scale.
  it.each([0.01, 0.1])('agrees with pixelmatch at a threshold of %s', (threshold) => {
    const random = seededRandom(42);
    const channel = () => Math.floor(random() * 256);
    let above = 0;
    for (let i = 0; i < 2000; i += 1) {
      const base: Rgb = [channel(), channel(), channel()];
      const spread = i % 2 ? 60 : 8;
      const head = base.map((value) =>
        Math.min(255, Math.max(0, value + Math.round((random() - 0.5) * spread))),
      ) as Rgb;
      const distance = colorDistance(base, head);
      // pixelmatch reads its cube roots from a table, so a pair on the limit can go either way.
      if (Math.abs(distance - threshold) < 0.0005) continue;
      const counted = pixelmatch(
        Uint8Array.of(...base, 255),
        Uint8Array.of(...head, 255),
        undefined,
        1,
        1,
        { threshold, includeAA: true },
      );
      expect(counted, `${base.join()} to ${head.join()}`).toBe(distance > threshold ? 1 : 0);
      above += counted;
    }
    expect(above).toBeGreaterThan(50);
  });
});

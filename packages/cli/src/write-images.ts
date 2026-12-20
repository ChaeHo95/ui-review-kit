import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { InspectReport, ReviewReport } from '@ui-review-kit/core';

export type CheckImagePaths = {
  base: string;
  head: string;
  diff: string;
};

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';

export function sanitizeRouteSlug(route: string): string {
  const trimmed = route.trim();
  if (trimmed === '' || trimmed === '/') {
    return 'root';
  }
  const normalized = trimmed
    .replace(/^\/+/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return normalized.length > 0 ? normalized : 'route';
}

// Reserve space for a hash, duplicate counters and the longest PNG suffix.
const MAX_SLUG_PREFIX = 220;

export function buildPrimaryCheckImageSlug(route: string, viewport: string): string {
  const slug = `${sanitizeRouteSlug(route)}-${viewport}`;
  return slug.length > MAX_SLUG_PREFIX ? buildHashedCheckImageSlug(route, viewport) : slug;
}

export function buildHashedCheckImageSlug(route: string, viewport: string): string {
  const baseSlug = `${sanitizeRouteSlug(route)}-${viewport}`;
  const hash = createHash('sha256').update(`${route}::${viewport}`).digest('hex').slice(0, 8);
  return `${baseSlug.slice(0, MAX_SLUG_PREFIX)}-${hash}`;
}

export function buildCheckImageSlug(
  route: string,
  viewport: string,
  usedSlugs: Set<string>,
): string {
  const baseSlug = buildPrimaryCheckImageSlug(route, viewport);
  if (!usedSlugs.has(baseSlug.toLowerCase())) {
    usedSlugs.add(baseSlug.toLowerCase());
    return baseSlug;
  }

  const hashedBase = buildHashedCheckImageSlug(route, viewport);
  let candidate = hashedBase;
  let suffix = 2;
  while (usedSlugs.has(candidate.toLowerCase())) {
    candidate = `${hashedBase}-${suffix}`;
    suffix += 1;
  }
  usedSlugs.add(candidate.toLowerCase());
  return candidate;
}

export function decodePngDataUrl(dataUrl: string): Buffer {
  if (!dataUrl.startsWith(PNG_DATA_URL_PREFIX)) {
    throw new Error('Expected a base64 PNG data URL.');
  }
  return Buffer.from(dataUrl.slice(PNG_DATA_URL_PREFIX.length), 'base64');
}

export function imageKey(route: string, viewport: string) {
  return createHash('sha256')
    .update(JSON.stringify([route, viewport]))
    .digest('hex');
}

const COMPARE_IMAGE_SUFFIXES = ['-base.png', '-head.png', '-diff.png'];
const INSPECT_IMAGE_SUFFIXES = ['-inspect.png'];

// Removes PNGs that the previous run of the same kind wrote for checks that no longer exist.
// The previous index is the only source of names: an out directory can be a folder such as
// "public" whose images directory holds the user's own "logo-base.png", and those files must
// survive. Without a readable index nothing is removed.
// This runs before the new images are written: on a case-insensitive file system a route
// renamed from "/Pricing" to "/pricing" reuses the old file, and removing afterwards would
// delete the image that was just written.
function removeStaleImages(
  imagesDir: string,
  indexName: string,
  suffixes: string[],
  current: Set<string>,
): void {
  let previous: unknown;
  try {
    previous = JSON.parse(readFileSync(path.join(imagesDir, indexName), 'utf8'));
  } catch {
    return;
  }
  if (typeof previous !== 'object' || previous === null || Array.isArray(previous)) {
    return;
  }
  for (const slug of Object.values(previous)) {
    if (typeof slug !== 'string' || slug === '' || path.basename(slug) !== slug) {
      continue;
    }
    for (const suffix of suffixes) {
      const name = `${slug}${suffix}`;
      if (current.has(name)) {
        continue;
      }
      try {
        unlinkSync(path.join(imagesDir, name));
      } catch {
        // Already gone, or not removable. Neither affects the current report.
      }
    }
  }
}

export function writeReportImages(report: ReviewReport, outDir: string): CheckImagePaths[] {
  const imagesDir = path.join(outDir, 'images');
  mkdirSync(imagesDir, { recursive: true });

  const usedSlugs = new Set<string>();
  const index: Record<string, string> = {};
  const paths = report.results.map((result) => {
    const slug = buildCheckImageSlug(result.route, result.viewport, usedSlugs);
    index[imageKey(result.route, result.viewport)] = slug;
    return {
      base: path.join(imagesDir, `${slug}-base.png`),
      head: path.join(imagesDir, `${slug}-head.png`),
      diff: path.join(imagesDir, `${slug}-diff.png`),
    };
  });
  removeStaleImages(
    imagesDir,
    'compare.json',
    COMPARE_IMAGE_SUFFIXES,
    new Set(
      paths.flatMap((item) => [item.base, item.head, item.diff]).map((p) => path.basename(p)),
    ),
  );
  report.results.forEach((result, i) => {
    const item = paths[i];
    if (!item) {
      return;
    }
    writeFileSync(item.base, decodePngDataUrl(result.screenshots.baseDataUrl));
    writeFileSync(item.head, decodePngDataUrl(result.screenshots.headDataUrl));
    writeFileSync(item.diff, decodePngDataUrl(result.screenshots.diffDataUrl));
  });
  writeFileSync(path.join(imagesDir, 'compare.json'), JSON.stringify(index));
  return paths;
}

export function writeInspectImages(report: InspectReport, outDir: string): string[] {
  const imagesDir = path.join(outDir, 'images');
  mkdirSync(imagesDir, { recursive: true });

  const usedSlugs = new Set<string>();
  const index: Record<string, string> = {};
  const paths = report.results.map((result) => {
    const slug = buildCheckImageSlug(result.route, result.viewport, usedSlugs);
    index[imageKey(result.route, result.viewport)] = slug;
    return path.join(imagesDir, `${slug}-inspect.png`);
  });
  removeStaleImages(
    imagesDir,
    'inspect.json',
    INSPECT_IMAGE_SUFFIXES,
    new Set(paths.map((p) => path.basename(p))),
  );
  report.results.forEach((result, i) => {
    const screenshotPath = paths[i];
    if (screenshotPath) {
      writeFileSync(screenshotPath, result.screenshot);
    }
  });
  writeFileSync(path.join(imagesDir, 'inspect.json'), JSON.stringify(index));
  return paths;
}

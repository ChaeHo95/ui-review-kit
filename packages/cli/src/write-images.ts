import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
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

export function writeReportImages(report: ReviewReport, outDir: string): CheckImagePaths[] {
  const imagesDir = path.join(outDir, 'images');
  mkdirSync(imagesDir, { recursive: true });

  const usedSlugs = new Set<string>();
  const index: Record<string, string> = {};
  const paths = report.results.map((result) => {
    const slug = buildCheckImageSlug(result.route, result.viewport, usedSlugs);
    index[imageKey(result.route, result.viewport)] = slug;
    const basePath = path.join(imagesDir, `${slug}-base.png`);
    const headPath = path.join(imagesDir, `${slug}-head.png`);
    const diffPath = path.join(imagesDir, `${slug}-diff.png`);

    writeFileSync(basePath, decodePngDataUrl(result.screenshots.baseDataUrl));
    writeFileSync(headPath, decodePngDataUrl(result.screenshots.headDataUrl));
    writeFileSync(diffPath, decodePngDataUrl(result.screenshots.diffDataUrl));

    return {
      base: basePath,
      head: headPath,
      diff: diffPath,
    };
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
    const screenshotPath = path.join(imagesDir, `${slug}-inspect.png`);
    writeFileSync(screenshotPath, result.screenshot);
    return screenshotPath;
  });
  writeFileSync(path.join(imagesDir, 'inspect.json'), JSON.stringify(index));
  return paths;
}

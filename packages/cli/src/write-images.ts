import { createHash } from 'node:crypto';
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  lstatSync,
  openSync,
  renameSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import type { InspectReport, ReviewReport } from '@ui-review-kit/core';
import { busyDeadline, discard, retryBusy } from './busy-files.js';
import { lockFolder, removeLeftovers, REPORT_FILES } from './output-folder.js';
import { linkLargeImages, reportHtmlParts, reportJsonParts } from './render-html.js';
import { finishBeforeStop } from './stop-signals.js';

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

/** Links each audit screenshot in `images/` to a route and viewport. */
export const AUDIT_INDEX = 'audit-index.json';

const COMPARE_IMAGE_SUFFIXES = ['-base.png', '-head.png', '-diff.png'];
const INSPECT_IMAGE_SUFFIXES = ['-inspect.png'];

type FileContent = string | Uint8Array | Iterable<string>;

function writeContent(file: string, content: FileContent): void {
  if (typeof content === 'string' || content instanceof Uint8Array) {
    writeFileSync(file, content);
    return;
  }
  const descriptor = openSync(file, 'w');
  try {
    for (const part of content) writeFileSync(descriptor, part);
  } finally {
    closeSync(descriptor);
  }
}

type Stage = (save: (file: string, content: FileContent) => void) => void;

function saveEvidence(imagesDir: string, indexName: string, suffixes: string[], stage: Stage) {
  finishBeforeStop(() => replaceEvidence(imagesDir, indexName, suffixes, stage));
}

/** The folder that the message names holds the only copy of earlier files, so it has to stay. */
export class RestoreError extends AggregateError {}

/**
 * Moves finished files into place and the files that they replace into `work`. If a step fails, it
 * puts everything back, or throws a RestoreError when that fails as well.
 */
export function swapFiles(work: string, files: Map<string, string>, targets: Iterable<string>) {
  const backups = new Map<string, string>();
  const installed: string[] = [];
  let deadline = busyDeadline();
  const move = (from: string, to: string) => retryBusy(() => renameSync(from, to), deadline);
  try {
    for (const file of targets) {
      const info = lstatSync(file, { throwIfNoEntry: false });
      if (!info) continue;
      if (!info.isFile()) {
        if (files.has(file)) throw new Error('Expected a regular output file: ' + file);
        continue;
      }
      // The number keeps names apart. The end of a long name is enough to recognize the file.
      const name = `old-${backups.size}-${path.basename(file).slice(-200)}`;
      const backup = path.join(work, name);
      move(file, backup);
      backups.set(file, backup);
    }
    for (const [file, temp] of files) {
      move(temp, file);
      installed.push(file);
    }
  } catch (error) {
    deadline = busyDeadline();
    try {
      for (const file of installed) retryBusy(() => unlinkSync(file), deadline);
      for (const [file, backup] of backups) move(backup, file);
    } catch (restoreError) {
      throw new RestoreError(
        [error, restoreError],
        `The results could not be saved, and earlier files could not be put back. They are in "${work}", and their names start with "old-".`,
        { cause: restoreError },
      );
    }
    throw error;
  }
}

// Finish all writes before replacing the last complete set. Keep backups on the same volume.
function replaceEvidence(imagesDir: string, indexName: string, suffixes: string[], stage: Stage) {
  removeLeftovers(imagesDir);
  const work = mkdtempSync(path.join(imagesDir, '.review-'));
  const files = new Map<string, string>();
  let keep = false;
  let release: (() => void) | undefined;
  try {
    stage((file, content) => {
      const temp = path.join(work, 'new-' + files.size);
      writeContent(temp, content);
      files.set(file, temp);
    });
    release = lockFolder(imagesDir);
    const targets = new Set(files.keys());
    addPreviousImages(imagesDir, indexName, suffixes, targets);
    swapFiles(work, files, targets);
  } catch (error) {
    keep = error instanceof RestoreError;
    throw error;
  } finally {
    release?.();
    if (!keep) discard(work);
  }
}

// Only the previous index can identify obsolete images. Preserve unrelated files.
function addPreviousImages(
  imagesDir: string,
  indexName: string,
  suffixes: string[],
  targets: Set<string>,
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
      targets.add(path.join(imagesDir, slug + suffix));
    }
  }
}

export function writeReportImages(
  report: ReviewReport,
  outDir: string,
  page?: { templateHtml: string; failOn?: string },
): CheckImagePaths[] {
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
  saveEvidence(imagesDir, 'compare.json', COMPARE_IMAGE_SUFFIXES, (save) => {
    report.results.forEach((result, i) => {
      const item = paths[i];
      if (!item) {
        return;
      }
      save(item.base, decodePngDataUrl(result.screenshots.baseDataUrl));
      save(item.head, decodePngDataUrl(result.screenshots.headDataUrl));
      save(item.diff, decodePngDataUrl(result.screenshots.diffDataUrl));
    });
    save(path.join(imagesDir, 'compare.json'), JSON.stringify(index));
    if (page !== undefined) {
      const saved = linkLargeImages(report, paths);
      const [json, html] = REPORT_FILES;
      save(path.join(outDir, json), reportJsonParts(saved));
      save(path.join(outDir, html), reportHtmlParts(page.templateHtml, saved, page.failOn));
    }
  });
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
  saveEvidence(imagesDir, 'inspect.json', INSPECT_IMAGE_SUFFIXES, (save) => {
    report.results.forEach((result, i) => {
      const screenshotPath = paths[i];
      if (screenshotPath) {
        save(screenshotPath, result.screenshot);
      }
    });
    save(path.join(imagesDir, 'inspect.json'), JSON.stringify(index));
  });
  return paths;
}

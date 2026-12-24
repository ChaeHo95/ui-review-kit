import {
  closeSync,
  openSync,
  readSync,
  existsSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs';
import path from 'node:path';
import { normalizeRoute } from '@ui-review-kit/core';
import { z } from 'zod';
import { CliUsageError } from '../cli-args/types.js';
import {
  AUDIT_INDEX,
  imageKey,
  buildHashedCheckImageSlug,
  buildPrimaryCheckImageSlug,
} from '../write-images.js';

export type StoredImageKind = 'inspect' | 'audit' | 'base' | 'head' | 'diff';

const VALID_VIEWPORT_SLUG = /^[a-zA-Z0-9_-]+$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function readStoredDimensions(file: string) {
  const header = Buffer.alloc(24);
  const fd = openSync(file, 'r');
  try {
    let offset = 0;
    while (offset < header.length) {
      const bytes = readSync(fd, header, offset, header.length - offset, offset);
      if (bytes === 0) return undefined;
      offset += bytes;
    }
    return readPngDimensions(header);
  } finally {
    closeSync(fd);
  }
}

export function readPngDimensions(buffer: Buffer): { width: number; height: number } | undefined {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return undefined;
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (width <= 0 || height <= 0) {
    return undefined;
  }
  return { width, height };
}

function isContainedSingleFile(parentDir: string, candidatePath: string): boolean {
  const relative = path.relative(parentDir, candidatePath);
  return (
    relative.length > 0 &&
    !relative.startsWith('..') &&
    !path.isAbsolute(relative) &&
    !relative.includes(path.sep) &&
    !relative.includes('/') &&
    !relative.includes('\\')
  );
}

/** Finds a route as it was given, percent-encoded as in an audit, or decoded. */
function findSlug(
  index: Record<string, string>,
  route: string,
  viewport: string,
): string | undefined {
  const spellings = [route];
  for (const convert of [encodeURI, decodeURI]) {
    try {
      spellings.push(convert(route));
    } catch {
      // The route has a stray percent sign or half a surrogate pair.
    }
  }
  return spellings.map((spelling) => index[imageKey(spelling, viewport)]).find(Boolean);
}

export function resolveVisualDiffImagePath(options: {
  cwd: string;
  outDir: string;
  route: string;
  viewport: string;
  kind: StoredImageKind;
}): { filePath: string; normalizedRoute: string; viewport: string } {
  const { cwd, outDir, route, viewport, kind } = options;

  if (route.split(/[/?#]/).includes('..') || route.includes('\0') || route.includes('\\')) {
    throw new CliUsageError('Invalid "route": path traversal sequences are not allowed.');
  }

  const trimmedViewport = viewport.trim();
  if (
    trimmedViewport.length === 0 ||
    trimmedViewport.includes('..') ||
    trimmedViewport.includes('\0') ||
    !VALID_VIEWPORT_SLUG.test(trimmedViewport)
  ) {
    throw new CliUsageError(
      `Invalid "viewport" "${viewport}". Use a valid viewport name without path separators.`,
    );
  }

  const normalizedRoute = normalizeRoute(route);
  const imagesDir = path.resolve(cwd, outDir, 'images');

  if (!existsSync(imagesDir)) {
    throw new CliUsageError(
      `Images directory not found at "${imagesDir}". Run ${kind === 'audit' ? 'audit_url' : 'inspect_url or compare_urls'} first.`,
    );
  }

  const realImagesDir = realpathSync(imagesDir);
  const primarySlug = buildPrimaryCheckImageSlug(normalizedRoute, trimmedViewport);
  const hashedSlug = buildHashedCheckImageSlug(normalizedRoute, trimmedViewport);
  const indexName =
    kind === 'audit' ? AUDIT_INDEX : kind === 'inspect' ? 'inspect.json' : 'compare.json';
  const indexPath = path.join(realImagesDir, indexName);
  const indexed = existsSync(indexPath);
  const slug = indexed
    ? findSlug(
        z.record(z.string(), z.string()).parse(JSON.parse(readFileSync(indexPath, 'utf8'))),
        normalizedRoute,
        trimmedViewport,
      )
    : undefined;
  // The names of audit screenshots are numbers, so only the index can link one to a route.
  if (kind === 'audit' && !indexed) {
    throw new CliUsageError(
      `No audit screenshot index in "${imagesDir}". Run audit_url again with this out directory.`,
    );
  }
  const candidateNames = slug
    ? [kind === 'audit' ? `${slug}.png` : `${slug}-${kind}.png`]
    : [`${hashedSlug}-${kind}.png`, `${primarySlug}-${kind}.png`];

  for (const fileName of candidateNames) {
    const candidatePath = path.resolve(imagesDir, fileName);
    if (!isContainedSingleFile(imagesDir, candidatePath)) {
      throw new CliUsageError('Refused to access path outside the report images directory.');
    }
    if (!existsSync(candidatePath)) {
      continue;
    }

    const realCandidate = realpathSync(candidatePath);
    if (!isContainedSingleFile(realImagesDir, realCandidate)) {
      throw new CliUsageError('Refused to follow symlink outside the report images directory.');
    }

    const stats = statSync(realCandidate);
    if ((!indexed || slug) && stats.isFile()) {
      return { filePath: realCandidate, normalizedRoute, viewport: trimmedViewport };
    }
  }

  throw new CliUsageError(
    `Visual diff image not found for route "${normalizedRoute}" (${trimmedViewport}, ${kind}) in "${imagesDir}". Use a route and viewport name from the latest check in this directory.`,
  );
}

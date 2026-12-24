import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReviewReport } from '@ui-review-kit/core';
import type { CheckImagePaths } from './write-images.js';

export const VIEWER_PLACEHOLDER = '<!--__UI_REVIEW_KIT_REPORT__-->';

/**
 * Characters of screenshot data that a report embeds. A browser shows an empty page for a script of
 * more than about 536 million characters, and Node.js cannot read a larger file as text.
 */
const MAX_EMBEDDED_CHARACTERS = 400_000_000;

export function serializeForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function splitAt(text: string, marker: string): [string, string] {
  const index = text.indexOf(marker);
  return [text.slice(0, index), text.slice(index + marker.length)];
}

/** The text of report.json, one check after the other, so that memory holds the images of one. */
export function* reportJsonParts(report: ReviewReport): Generator<string> {
  const [start, end] = splitAt(
    JSON.stringify({ ...report, results: [] }, null, 2),
    '\n  "results": []',
  );
  yield `${start}\n  "results": [`;
  const [listStart, listEnd] = ['{\n  "results": [', '\n  ]\n}'];
  for (const [index, result] of report.results.entries()) {
    const text = JSON.stringify({ results: [result] }, null, 2);
    yield (index > 0 ? ',' : '') + text.slice(listStart.length, -listEnd.length);
  }
  yield `${report.results.length > 0 ? '\n  ' : ''}]${end}\n`;
}

export function embedsImages(report: ReviewReport, limit = MAX_EMBEDDED_CHARACTERS): boolean {
  let size = 0;
  for (const { screenshots } of report.results) {
    const { baseDataUrl, headDataUrl, diffDataUrl } = screenshots;
    size += baseDataUrl.length + headDataUrl.length + diffDataUrl.length;
  }
  return size <= limit;
}

/** Points a report at its files in `images/` when the screenshots are too large to embed. */
export function linkLargeImages(
  report: ReviewReport,
  images: CheckImagePaths[],
  limit?: number,
): ReviewReport {
  if (embedsImages(report, limit)) return report;
  const results = report.results.map((result, index) => {
    const files = images[index];
    if (!files) return result;
    const screenshots = {
      ...result.screenshots,
      baseDataUrl: `images/${path.basename(files.base)}`,
      headDataUrl: `images/${path.basename(files.head)}`,
      diffDataUrl: `images/${path.basename(files.diff)}`,
    };
    return { ...result, screenshots };
  });
  return { ...report, results };
}

/** The text of report.html, one check after the other. */
export function* reportHtmlParts(
  templateHtml: string,
  report: ReviewReport,
  failOn?: string,
): Generator<string> {
  if (!templateHtml.includes(VIEWER_PLACEHOLDER)) {
    throw new Error(
      `Viewer HTML template is missing required injection placeholder "${VIEWER_PLACEHOLDER}".`,
    );
  }
  const [before, after] = splitAt(templateHtml, VIEWER_PLACEHOLDER);
  const [start, end] = splitAt(
    serializeForInlineScript({ ...report, results: [], ...(failOn ? { failOn } : {}) }),
    ',"results":[]',
  );
  yield `${before}<script>window.__UI_REVIEW_KIT_REPORT__=${start},"results":[`;
  for (const [index, result] of report.results.entries()) {
    const { headDataUrl, ...shared } = result.screenshots;
    // The viewer shows the base image for both sides of an unchanged check.
    const screenshots = headDataUrl === shared.baseDataUrl ? shared : result.screenshots;
    yield (index > 0 ? ',' : '') + serializeForInlineScript({ ...result, screenshots });
  }
  yield `]${end};</script>${after}`;
}

export function loadViewerTemplate(customTemplatePath?: string): string {
  if (customTemplatePath) {
    if (!existsSync(customTemplatePath)) {
      throw new Error(`Viewer HTML template not found at "${customTemplatePath}".`);
    }
    return readFileSync(customTemplatePath, 'utf8');
  }

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, 'viewer-template.html'),
    path.resolve(currentDir, '../../viewer/dist/index.html'),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return readFileSync(candidate, 'utf8');
    }
  }

  throw new Error(
    `Viewer HTML template not found. Checked: ${candidates.join(', ')}. Rebuild @ui-review-kit/viewer and ui-review-kit.`,
  );
}

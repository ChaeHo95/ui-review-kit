import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReviewReport } from '@ui-review-kit/core';

export const VIEWER_PLACEHOLDER = '<!--__UI_REVIEW_KIT_REPORT__-->';

export function serializeReportForInlineScript(report: ReviewReport): string {
  return JSON.stringify(report)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

export function renderReportHtml(
  templateHtml: string,
  report: ReviewReport,
  failOn?: string,
): string {
  if (!templateHtml.includes(VIEWER_PLACEHOLDER)) {
    throw new Error(
      `Viewer HTML template is missing required injection placeholder "${VIEWER_PLACEHOLDER}".`,
    );
  }

  const payload = failOn ? { ...report, failOn } : report;
  const serialized = serializeReportForInlineScript(payload);
  const inlineScript = `<script>window.__UI_REVIEW_KIT_REPORT__=${serialized};</script>`;

  return templateHtml.replace(VIEWER_PLACEHOLDER, () => inlineScript);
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

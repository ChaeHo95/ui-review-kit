import type { RouteDiffResult } from '@ui-review-kit/core/types';

export const VISUAL_DIFF_THRESHOLD = 0.001;

export type RouteStatus = 'pass' | 'warn' | 'fail';
export type FailOnPolicy = 'none' | 'regressions' | 'visual';

export function countCountedConsoleErrors(result: RouteDiffResult): number {
  return result.newConsoleIssues.filter(
    (issue) =>
      issue.level === 'error' || issue.source === 'pageerror' || issue.source === 'hydration',
  ).length;
}

export function countNetworkRegressions(result: RouteDiffResult): number {
  return result.networkDiff.statusChanged.filter((change) => change.isRegression).length;
}

export function countNetworkDiffTotal(result: RouteDiffResult): number {
  return (
    result.networkDiff.statusChanged.length +
    result.networkDiff.responseKeysChanged.length +
    result.networkDiff.added.length +
    result.networkDiff.removed.length
  );
}

/** Describes a document status that a scenario role did not expect, otherwise undefined. */
export function describeStatusMismatch({ documentStatus }: RouteDiffResult): string | undefined {
  if (!documentStatus) return undefined;
  const { expected } = documentStatus;
  const sides = (['base', 'head'] as const)
    .filter((side) => documentStatus[side] !== expected)
    .map(
      (side) =>
        `${side} ${documentStatus[side] === null ? 'no HTTP status' : `HTTP ${documentStatus[side]}`}`,
    )
    .join(', ');
  return sides ? `${sides[0]?.toUpperCase()}${sides.slice(1)}, expected ${expected}` : undefined;
}

export function countRouteRegressions(result: RouteDiffResult): number {
  return (
    result.newLayoutIssues.length +
    countCountedConsoleErrors(result) +
    countNetworkRegressions(result)
  );
}

export function hasRouteRegression(result: RouteDiffResult): boolean {
  return countRouteRegressions(result) > 0;
}

// Reports from the current CLI carry a precomputed flag. Older reports fall back to the ratio.
export function isVisualChange(
  result: RouteDiffResult,
  visualThreshold = VISUAL_DIFF_THRESHOLD,
): boolean {
  return result.screenshots.changed ?? result.screenshots.diffRatio > visualThreshold;
}

export function getRouteStatus(
  result: RouteDiffResult,
  visualThreshold = VISUAL_DIFF_THRESHOLD,
): RouteStatus {
  if (hasRouteRegression(result) || describeStatusMismatch(result)) {
    return 'fail';
  }

  const hasNetworkChanges =
    result.networkDiff.added.length > 0 ||
    result.networkDiff.removed.length > 0 ||
    result.networkDiff.responseKeysChanged.length > 0;

  if (isVisualChange(result, visualThreshold) || hasNetworkChanges) {
    return 'warn';
  }

  return 'pass';
}

export function failsPolicy(
  result: RouteDiffResult,
  policy: FailOnPolicy,
  visualThreshold = VISUAL_DIFF_THRESHOLD,
): boolean {
  // The plan states the expected status, so a mismatch fails under every policy.
  if (describeStatusMismatch(result)) {
    return true;
  }
  if (policy === 'none') {
    return false;
  }
  return (
    hasRouteRegression(result) || (policy === 'visual' && isVisualChange(result, visualThreshold))
  );
}

export function formatDiffPercent(diffRatio: number): string {
  return `${(diffRatio * 100).toFixed(2)}%`;
}

export function formatUtcTimestamp(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return isoTimestamp;
  }

  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes} UTC`;
}

export type OverflowMetrics = {
  overflowPx: number;
  viewportWidth: number;
};

/** Reads the pixel numbers out of a horizontal-overflow detail sentence. */
export function parseOverflowDetail(detail: string): OverflowMetrics | undefined {
  const viewportMatch = /viewport width \((\d+)px/.exec(detail);
  const edgeMatch =
    /right edge \((\d+)px\)/.exec(detail) ?? /scrollWidth[=\s(]+(\d+)px/.exec(detail);
  if (!viewportMatch || !edgeMatch) {
    return undefined;
  }
  const viewportWidth = Number.parseInt(viewportMatch[1] ?? '', 10);
  const edge = Number.parseInt(edgeMatch[1] ?? '', 10);
  if (!Number.isFinite(viewportWidth) || !Number.isFinite(edge) || edge <= viewportWidth) {
    return undefined;
  }
  return { overflowPx: edge - viewportWidth, viewportWidth };
}

export function parseBrokenImageUrl(detail: string): string | undefined {
  const match = /^Broken image:\s*(.+)$/.exec(detail);
  return match?.[1];
}

export function truncateMiddle(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  const tail = Math.ceil((maxLength - 1) * 0.6);
  const head = maxLength - 1 - tail;
  return `${text.slice(0, head)}\u2026${text.slice(text.length - tail)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Returns a reason when the injected payload cannot be rendered, otherwise undefined. */
export function describeInvalidReport(value: unknown): string | undefined {
  if (!isRecord(value)) {
    return 'The report payload is not an object.';
  }
  if (!Array.isArray(value.results)) {
    return 'The report payload has no "results" list.';
  }
  if (!isRecord(value.summary) || typeof value.summary.status !== 'string') {
    return 'The report payload has no "summary" object with a status.';
  }
  if (!Array.isArray(value.routes) || !Array.isArray(value.viewports)) {
    return 'The report payload has no "routes" or "viewports" list.';
  }
  const isRecordList = (list: unknown): boolean => Array.isArray(list) && list.every(isRecord);
  const hasScreenshots = (shots: unknown): boolean =>
    isRecord(shots) &&
    ['baseDataUrl', 'headDataUrl', 'diffDataUrl'].every((key) => typeof shots[key] === 'string') &&
    ['width', 'height', 'diffPixels', 'diffRatio'].every((key) => Number.isFinite(shots[key]));
  const hasNetworkDiff = (diff: unknown): boolean =>
    isRecord(diff) &&
    ['added', 'removed', 'statusChanged', 'responseKeysChanged'].every((key) =>
      isRecordList(diff[key]),
    );
  const index = value.results.findIndex(
    (result) =>
      !isRecord(result) ||
      typeof result.route !== 'string' ||
      typeof result.viewport !== 'string' ||
      !hasScreenshots(result.screenshots) ||
      !hasNetworkDiff(result.networkDiff) ||
      ![
        result.newLayoutIssues,
        result.existingLayoutIssues,
        result.newConsoleIssues,
        result.existingConsoleIssues,
      ].every(isRecordList),
  );
  if (index >= 0) {
    return `Check ${index + 1} in the report payload is missing required fields.`;
  }
  return undefined;
}

import type { RouteDiffResult } from '@ui-review-kit/core/types';

export const VISUAL_DIFF_THRESHOLD = 0.001;

export type RouteStatus = 'pass' | 'warn' | 'fail';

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

export function getRouteStatus(result: RouteDiffResult): RouteStatus {
  if (hasRouteRegression(result)) {
    return 'fail';
  }

  const hasVisualDiff = result.screenshots.diffRatio > VISUAL_DIFF_THRESHOLD;
  const hasNetworkChanges =
    result.networkDiff.added.length > 0 ||
    result.networkDiff.removed.length > 0 ||
    result.networkDiff.responseKeysChanged.length > 0;

  if (hasVisualDiff || hasNetworkChanges) {
    return 'warn';
  }

  return 'pass';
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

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

export function hasRouteRegression(result: RouteDiffResult): boolean {
  return (
    result.newLayoutIssues.length > 0 ||
    countCountedConsoleErrors(result) > 0 ||
    countNetworkRegressions(result) > 0
  );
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

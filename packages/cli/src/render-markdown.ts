import {
  DEFAULT_VISUAL_THRESHOLD,
  isVisualChange,
  isCountedConsoleError,
  type ReviewReport,
  type RouteDiffResult,
} from '@ui-review-kit/core';

export const MARKDOWN_COMMENT_MARKER = '<!-- ui-review-kit-comment -->';

function escapeMarkdownCell(value: string): string {
  return value.replaceAll('|', '\\|').replaceAll('\r\n', ' ').replaceAll('\n', ' ');
}

function getRouteCheckStatus(
  result: RouteDiffResult,
  visualThreshold: number,
): 'pass' | 'warn' | 'fail' {
  const consoleErrors = result.newConsoleIssues.filter(isCountedConsoleError).length;
  const networkRegressions = result.networkDiff.statusChanged.filter(
    (change) => change.isRegression,
  ).length;

  if (result.newLayoutIssues.length > 0 || consoleErrors > 0 || networkRegressions > 0) {
    return 'fail';
  }

  const hasNetworkChanges =
    result.networkDiff.added.length > 0 ||
    result.networkDiff.removed.length > 0 ||
    result.networkDiff.responseKeysChanged.length > 0;

  if (isVisualChange(result.screenshots, visualThreshold) || hasNetworkChanges) {
    return 'warn';
  }

  return 'pass';
}

export function renderMarkdownSummary(
  report: ReviewReport,
  policy?: string,
  exitCode?: 0 | 1,
): string {
  const { summary } = report;
  const statusLabel = summary.status.toUpperCase();
  const checkWord = summary.totalChecks === 1 ? 'check' : 'checks';

  const lines: string[] = [
    MARKDOWN_COMMENT_MARKER,
    '## ui-review-kit summary',
    '',
    `Status: ${statusLabel} (${summary.totalChecks} ${checkWord})`,
    ...(policy ? [`Policy: ${policy} | Exit code: ${exitCode}`] : []),
    `Base: ${report.baseUrl}`,
    `Head: ${report.headUrl}`,
    '',
    '| Metric | Count |',
    '| --- | ---: |',
    `| Visual changes | ${summary.visualChanges} |`,
    `| New layout issues | ${summary.newLayoutIssues} |`,
    `| New console errors | ${summary.newConsoleErrors} |`,
    `| Network regressions | ${summary.networkRegressions} |`,
    '',
    '### Route checks',
    '',
  ];

  if (report.results.length === 0) {
    lines.push('No route checks were recorded.');
  } else {
    lines.push('| Route | Viewport | Visual diff | Layout | Console | Network | Status |');
    lines.push('| --- | --- | ---: | ---: | ---: | ---: | --- |');

    for (const result of report.results) {
      const diffPct = `${(result.screenshots.diffRatio * 100).toFixed(2)}%`;
      const layoutCount = result.newLayoutIssues.length;
      const consoleCount = result.newConsoleIssues.filter(isCountedConsoleError).length;
      const networkCount = result.networkDiff.statusChanged.filter(
        (change) => change.isRegression,
      ).length;
      const routeStatus = getRouteCheckStatus(
        result,
        report.visualThreshold ?? DEFAULT_VISUAL_THRESHOLD,
      );

      lines.push(
        `| \`${escapeMarkdownCell(result.route)}\` | \`${result.viewport}\` | ${diffPct} | ${layoutCount} | ${consoleCount} | ${networkCount} | ${routeStatus} |`,
      );
    }
  }

  // The table gives the numbers; these lines say what they mean for each changed check.
  const visualNotes = report.results
    .filter(
      (result) =>
        result.screenshots.summary !== undefined &&
        isVisualChange(result.screenshots, report.visualThreshold ?? DEFAULT_VISUAL_THRESHOLD),
    )
    .map(
      (result) =>
        `- \`${escapeMarkdownCell(result.route)}\` (\`${result.viewport}\`): ${escapeMarkdownCell(result.screenshots.summary ?? '')}`,
    );
  if (visualNotes.length > 0) {
    lines.push('', '### Visual changes', '', ...visualNotes);
  }

  const captureWarnings = report.results.flatMap((result) =>
    (result.captureWarnings ?? []).map(
      (warning) =>
        `- \`${escapeMarkdownCell(result.route)}\` (\`${result.viewport}\`): ${escapeMarkdownCell(warning)}`,
    ),
  );
  if (captureWarnings.length > 0) {
    lines.push('', '### Capture warnings', '', ...captureWarnings);
  }

  return `${lines.join('\n')}\n`;
}

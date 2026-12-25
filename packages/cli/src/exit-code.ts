import type { InspectSummary, ReviewSummary } from '@ui-review-kit/core';
import type { FailOnMode, InspectFailOnMode } from './config.js';

/** The CLI and the MCP tools end a comparison with the same code. */
export function determineExitCode(summary: ReviewSummary, failOn: FailOnMode): 0 | 1 {
  if (failOn === 'none') {
    return 0;
  }
  if (failOn === 'visual') {
    return summary.status === 'fail' || summary.visualChanges > 0 ? 1 : 0;
  }
  return summary.status === 'fail' ? 1 : 0;
}

export function determineInspectExitCode(
  summary: InspectSummary,
  failOn: InspectFailOnMode,
): 0 | 1 {
  if (failOn === 'none') {
    return 0;
  }
  return summary.status === 'fail' ? 1 : 0;
}

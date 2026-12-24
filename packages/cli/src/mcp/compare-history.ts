import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { compareReports, type HistoryEntry } from '../history.js';
import { SAVED_IMAGE_TOOL } from './annotations.js';
import type { McpToolContext } from './context.js';
import { toMcpErrorResult, toMcpFailure } from './errors.js';
import { historyOutputSchema } from './output-schemas.js';
import { toMcpJsonResult } from './result.js';
import { compareHistoryInputSchema } from './schemas.js';

function historyNextSteps(history: HistoryEntry[]): string[] {
  const steps: string[] = [];
  history.forEach(({ delta }, index) => {
    if (!delta) return;
    const name = `report ${index + 1}`;
    if (delta.added || delta.removed)
      steps.push(
        `Coverage changed in ${name}: ${delta.added} added and ${delta.removed} removed checks. Do not read a change in the totals as a trend.`,
      );
    if (delta.newVisualChanges)
      steps.push(
        `Open ${name} for ${delta.newVisualChanges} new visual change${delta.newVisualChanges === 1 ? '' : 's'}.`,
      );
    const rising = [
      ...(delta.consoleErrors > 0 ? ['console errors'] : []),
      ...(delta.layoutIssues > 0 ? ['layout issues'] : []),
      ...(delta.networkRegressions > 0 ? ['network regressions'] : []),
    ];
    if (rising.length) steps.push(`Open ${name} for more ${rising.join(', ')} than before.`);
  });
  return steps.length
    ? steps
    : ['No new problems between these reports. Read summary.status of the last one for its state.'];
}

export function registerCompareHistory(server: McpServer, { cwd }: McpToolContext): void {
  server.registerTool(
    'compare_history',
    {
      title: 'Compare saved reports over time',
      description:
        'Read two or more saved report.json files in order and count what changed between them. Opens no browser and writes nothing. Returns counts without URLs or screenshots. Read nextSteps first.',
      annotations: SAVED_IMAGE_TOOL,
      inputSchema: compareHistoryInputSchema,
      outputSchema: historyOutputSchema,
    },
    (args) => {
      try {
        const outcome = compareReports(args.reports.map((file) => path.resolve(cwd, file)));
        if (!outcome.ok)
          return toMcpFailure({
            code: 'INVALID_ARGS',
            message: outcome.error,
            hint: 'Pass report.json files of comparisons, oldest first. Reports of inspect_url and audit_url do not fit.',
          });
        const { history } = outcome;
        return toMcpJsonResult({ exitCode: 0, nextSteps: historyNextSteps(history), history });
      } catch (error) {
        return toMcpErrorResult(error, 'compare_history');
      }
    },
  );
}

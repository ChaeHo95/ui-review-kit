import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { CliIo } from './index.js';

const count = z.number().int().nonnegative();
export const comparisonSchema = z.object({
  schemaVersion: z.literal('0.1'),
  createdAt: z.iso.datetime({ offset: true }),
  summary: z.object({
    status: z.enum(['pass', 'warn', 'fail']),
    totalChecks: count,
    visualChanges: count,
    newConsoleErrors: count,
    newLayoutIssues: count,
    networkRegressions: count,
  }),
  viewports: z.array(
    z.object({ name: z.string(), width: count.positive(), height: count.positive() }),
  ),
  results: z.array(
    z.object({
      route: z.string(),
      viewport: z.string(),
      screenshots: z.object({ changed: z.boolean() }),
    }),
  ),
});

function snapshot(filename: string) {
  const data = comparisonSchema.parse(JSON.parse(readFileSync(filename, 'utf8')));
  const keys = new Map<string, boolean>();
  for (const item of data.results) {
    const size = data.viewports.find((v) => v.name === item.viewport);
    const key = JSON.stringify([item.route, size]);
    if (!size || keys.has(key)) throw Error('Invalid check');
    keys.set(key, item.screenshots.changed);
  }
  if (
    data.summary.totalChecks !== keys.size ||
    data.summary.visualChanges !== [...keys.values()].filter(Boolean).length
  )
    throw Error('Invalid totals');
  return { createdAt: data.createdAt, summary: data.summary, keys };
}

type Summary = z.infer<typeof comparisonSchema>['summary'];
export type HistoryEntry = {
  createdAt: string;
  summary: Summary;
  delta: Record<
    | 'added'
    | 'removed'
    | 'newVisualChanges'
    | 'clearedVisualChanges'
    | 'visualChanges'
    | 'consoleErrors'
    | 'layoutIssues'
    | 'networkRegressions',
    number
  > | null;
};

/** Compares saved reports in order, for the CLI and for `compare_history`. */
export function compareReports(
  files: string[],
): { ok: true; history: HistoryEntry[] } | { ok: false; error: string } {
  if (files.length < 2)
    return { ok: false, error: 'Provide at least two report.json files in comparison order.' };
  const history: HistoryEntry[] = [];
  let previous: ReturnType<typeof snapshot> | undefined;
  for (const file of files) {
    let current: ReturnType<typeof snapshot>;
    try {
      current = snapshot(file);
    } catch {
      return {
        ok: false,
        error: 'Invalid or unreadable comparison report at position ' + (history.length + 1),
      };
    }
    const { createdAt, summary, keys } = current;
    const delta = previous
      ? {
          added: 0,
          removed: 0,
          newVisualChanges: 0,
          clearedVisualChanges: 0,
          visualChanges: summary.visualChanges - previous.summary.visualChanges,
          consoleErrors: summary.newConsoleErrors - previous.summary.newConsoleErrors,
          layoutIssues: summary.newLayoutIssues - previous.summary.newLayoutIssues,
          networkRegressions: summary.networkRegressions - previous.summary.networkRegressions,
        }
      : null;
    if (previous && delta) {
      for (const [key, changed] of keys) {
        const prior = previous.keys.get(key);
        if (prior === undefined) delta.added++;
        else if (changed && !prior) delta.newVisualChanges++;
        else if (!changed && prior) delta.clearedVisualChanges++;
      }
      for (const key of previous.keys.keys()) if (!keys.has(key)) delta.removed++;
    }
    history.push({ createdAt, summary, delta });
    previous = current;
  }
  return { ok: true, history };
}

export function runHistory(files: string[], io: CliIo): 0 | 2 {
  const cwd = io.env?.cwd ?? process.cwd();
  const outcome = compareReports(files.map((file) => path.resolve(cwd, file)));
  if (!outcome.ok) {
    io.stdout(JSON.stringify({ exitCode: 2, error: outcome.error }));
    return 2;
  }
  io.stdout(JSON.stringify({ exitCode: 0, history: outcome.history }));
  return 0;
}

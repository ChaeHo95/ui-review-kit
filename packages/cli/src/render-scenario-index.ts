import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isCountedConsoleError, type ConsoleIssue } from '@ui-review-kit/core';
import { discard, retryBusy } from './busy-files.js';
import { escapeHtml } from './escape-html.js';
import type { AgentCheckEvidence } from './json-output.js';
import { counted } from './render-audit.js';
import type { ScenarioResult } from './scenario.js';

// Marks a page of this tool, so a run never replaces another index.html in the same folder.
const GENERATOR = '<meta name="generator" content="ui-review-kit scenario">';
const LABELS = ['Passed', 'Failed', 'Not verified'] as const;

function readChecks(review: unknown): Partial<AgentCheckEvidence>[] {
  if (typeof review !== 'object' || review === null || !('checks' in review)) return [];
  return Array.isArray(review.checks) ? review.checks : [];
}

/** Says what a check found, with counts only. The report has the messages and the pictures. */
function describeFindings(check: Partial<AgentCheckEvidence>): string[] {
  const { visual, layout, console: messages = [], network } = check;
  const overflow = layout?.horizontalOverflow?.offendingSelectors.length ?? 0;
  const layoutIssues = overflow + (layout?.brokenImages.length ?? 0);
  const errors = messages.filter((entry) => isCountedConsoleError(entry as ConsoleIssue)).length;
  const regressions = network?.regressions.length ?? 0;
  const found = [
    ...(visual?.changed
      ? [
          `${visual.diffPixels.toLocaleString('en-US')} pixels differ (${(visual.diffRatio * 100).toFixed(2)}%)`,
        ]
      : []),
    ...(layoutIssues ? [counted(layoutIssues, 'layout issue')] : []),
    ...(errors ? [counted(errors, 'console error')] : []),
    ...(regressions ? [counted(regressions, 'network regression')] : []),
  ];
  return found.length ? [`${check.route}, ${check.viewport}: ${found.join(', ')}`] : [];
}

function renderList(title: string, lines: string[]): string {
  if (lines.length === 0) return '';
  const items = lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('');
  return `<h3>${title} (${lines.length})</h3><ul>${items}</ul>`;
}

function renderRole(result: ScenarioResult): string {
  const { role, exitCode, failure, statusMismatches = [], error } = result;
  const checks = readChecks(result.review);
  const warnings = checks.reduce((total, check) => total + (check.captureWarnings?.length ?? 0), 0);
  const lines = [
    ...(error ? [error] : []),
    ...(failure
      ? [
          `Step ${failure.step} (${failure.action}) on ${failure.side} stopped with ${failure.reason}` +
            `${failure.route ? ` at ${failure.route}` : ''}${failure.viewport ? `, ${failure.viewport}` : ''}.`,
          failure.hint,
        ]
      : []),
    ...(warnings
      ? [
          warnings === 1
            ? '1 capture warning. Read it in the report.'
            : `${warnings} capture warnings. Read them in the report.`,
        ]
      : []),
  ];
  const mismatches = statusMismatches.map(
    ({ route, viewport, side, expected, actual }) =>
      `${route}, ${viewport}, ${side}: ${actual === null ? 'no HTTP status' : `HTTP ${actual}`}, expected ${expected}`,
  );
  // A role that did not finish saves no report, and an older one may still be in its folder.
  const link =
    exitCode === 2
      ? '<p>This run saved no report for the role.</p>'
      : `<p><a href="./${encodeURIComponent(role)}/report.html">Open the ${escapeHtml(role)} report</a></p>`;
  return `<section><h2>${escapeHtml(role)}</h2><p class="s${exitCode}"><strong>${LABELS[exitCode]}</strong> (exit code ${exitCode})</p>
${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}${renderList(
    'Failed checks',
    exitCode === 1 ? checks.flatMap(describeFindings) : [],
  )}${renderList('Unexpected HTTP status', mismatches)}${link}</section>`;
}

export function renderScenarioIndex(results: ScenarioResult[]): string {
  const count = (code: number) => results.filter((result) => result.exitCode === code).length;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${GENERATOR}<title>Scenario results | UI Review Kit</title><style>
:root{color-scheme:light dark;--ink:#173238;--accent:#00665b;--bad:#a11a2b;--line:#cadbd8;--card:white;background:#f3f7f6}
@media(prefers-color-scheme:dark){:root{--ink:#eef6f5;--accent:#78e6cb;--bad:#ffa3ad;--card:#182a31;--line:#476067;background:#102027}}
body{font:1rem/1.55 system-ui;color:var(--ink);margin:2rem auto;padding:0 4%;max-width:860px;overflow-wrap:anywhere}
h1,h2,h3,p{margin:0 0 .7rem}small{color:var(--accent);font-weight:700;letter-spacing:.08em}
section{background:var(--card);border:1px solid var(--line);padding:clamp(1rem,3vw,2rem);border-radius:16px;margin:1.5rem 0}
.s0 strong{color:var(--accent)}.s1 strong,.s2 strong{color:var(--bad)}
a{color:var(--accent);text-underline-offset:.2em}:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
</style></head><body><main><small>UI REVIEW KIT</small><h1>Scenario results</h1>
<p>${results.length} role${results.length === 1 ? '' : 's'}: ${count(0)} passed, ${count(1)} failed, ${count(2)} not verified.</p>
${results.map(renderRole).join('\n')}</main></body></html>`;
}

/** Writes `index.html`. Returns a warning when the page could not be written. */
export function writeScenarioIndex(
  results: ScenarioResult[],
  outDir: string,
): { indexHtmlPath: string } | { indexWarning: string } {
  const file = path.join(outDir, 'index.html');
  const temp = path.join(outDir, `.index-${process.pid}.html`);
  try {
    // A run in which no role reached the browser has not created the folder.
    mkdirSync(outDir, { recursive: true });
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (info && !(info.isFile() && readFileSync(file, 'utf8').includes(GENERATOR)))
      return {
        indexWarning:
          'The output directory has another index.html, so no summary page was written. Use a separate output directory.',
      };
    writeFileSync(temp, renderScenarioIndex(results));
    retryBusy(() => renameSync(temp, file));
    return { indexHtmlPath: file };
  } catch {
    discard(temp);
    return {
      indexWarning: 'The summary page could not be written. The role reports are not affected.',
    };
  }
}

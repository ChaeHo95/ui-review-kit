import { spawn } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  SCHEMA_VERSION,
  runReview,
  type ReviewReport,
  type ReviewSummary,
} from '@ui-review-kit/core';
import { buildAgentJsonSummary, formatJsonError } from './json-output.js';
import { CliUsageError, parseCliArgs, type FailOnMode, type ParseArgsEnv } from './parse-args.js';
import { loadViewerTemplate, renderReportHtml } from './render-html.js';
import { renderMarkdownSummary } from './render-markdown.js';
import { writeReportImages, type CheckImagePaths } from './write-images.js';

export const CLI_VERSION = '0.1.0';

export function formatVersion(): string {
  return `ui-review-kit v${CLI_VERSION} (schema ${SCHEMA_VERSION})`;
}

export function formatHelp(): string {
  return [
    'Usage: ui-review-kit --base <url> --head <url> [options]',
    'Alias: urk --base <url> --head <url> [options]',
    '',
    'Options:',
    '  --base <url>             Base environment URL (http:// or https://, required unless set in config)',
    '  --head <url>             Head environment URL (http:// or https://, required unless set in config)',
    '  --routes <list>          Comma-separated routes (default: /)',
    '  --viewports <list>       Comma-separated viewports: desktop,mobile (default: desktop,mobile)',
    '  --out <dir>              Output directory for report.json and report.html (default: .ui-review-kit)',
    '  --markdown-out <path>    Write a Markdown summary file for pull request comments',
    '  --fail-on <mode>         Exit 1 policy: none, regressions, visual (default: regressions)',
    '  --open                   Open report.html in the default browser',
    '  --no-open                Do not open report.html automatically',
    '  --timeout <ms>           Navigation timeout per route in ms (default: 15000)',
    '  --config, -c <path>      Path to JSON config file (default: ui-review-kit.config.json if present)',
    '  --no-config              Ignore ui-review-kit.config.json in the current directory',
    '  --json                   Print compact JSON summary to stdout',
    '  --help, -h               Show this help message',
    '  --version, -v            Show CLI version',
    '',
    'Config file:',
    '  Automatically loads ./ui-review-kit.config.json when present unless --no-config is set.',
    '  Precedence: CLI flags > config file > built-in defaults.',
  ].join('\n');
}

export function determineExitCode(summary: ReviewSummary, failOn: FailOnMode): 0 | 1 {
  if (failOn === 'none') {
    return 0;
  }
  if (failOn === 'visual') {
    return summary.status === 'fail' || summary.visualChanges > 0 ? 1 : 0;
  }
  return summary.status === 'fail' ? 1 : 0;
}

export function formatTerminalSummary(
  report: ReviewReport,
  reportJsonPath: string,
  reportHtmlPath: string,
  markdownSummaryPath?: string,
): string {
  const { summary } = report;
  const lines = [
    `ui-review-kit summary: ${summary.status.toUpperCase()}`,
    `Base: ${report.baseUrl}`,
    `Head: ${report.headUrl}`,
    `Checks: ${summary.totalChecks} | Visual changes: ${summary.visualChanges} | Console errors: ${summary.newConsoleErrors} | Layout issues: ${summary.newLayoutIssues} | Network regressions: ${summary.networkRegressions}`,
    '',
    'Route checks:',
  ];

  for (const result of report.results) {
    const diffPct = `${(result.screenshots.diffRatio * 100).toFixed(2)}%`;
    const netRegressions = result.networkDiff.statusChanged.filter((c) => c.isRegression).length;
    lines.push(
      `  ${result.route} [${result.viewport}] diff=${diffPct} layout=${result.newLayoutIssues.length} console=${result.newConsoleIssues.length} netReg=${netRegressions}`,
    );
  }

  lines.push('');
  lines.push(`JSON report: ${reportJsonPath}`);
  lines.push(`HTML report: ${reportHtmlPath}`);
  if (markdownSummaryPath !== undefined) {
    lines.push(`Markdown summary: ${markdownSummaryPath}`);
  }

  return lines.join('\n');
}

export function formatJsonSummary(
  report: ReviewReport,
  reportJsonPath: string,
  reportHtmlPath: string,
  exitCode: 0 | 1 = report.summary.status === 'fail' ? 1 : 0,
  imagePaths: CheckImagePaths[] = [],
  markdownSummaryPath?: string,
): string {
  return JSON.stringify(
    buildAgentJsonSummary(
      report,
      reportJsonPath,
      reportHtmlPath,
      exitCode,
      imagePaths,
      markdownSummaryPath,
    ),
  );
}

export function openReportInBrowser(reportHtmlPath: string): void {
  const absolutePath = path.resolve(reportHtmlPath);
  let command: string;
  let args: string[];

  if (process.platform === 'darwin') {
    command = 'open';
    args = [absolutePath];
  } else if (process.platform === 'win32') {
    command = 'cmd';
    args = ['/c', 'start', '', absolutePath];
  } else {
    command = 'xdg-open';
    args = [absolutePath];
  }

  try {
    const child = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
    });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    // Ignore browser launch errors so report generation succeeds cleanly.
  }
}

export type CliIo = {
  stdout: (message: string) => void;
  stderr: (message: string) => void;
  env?: ParseArgsEnv;
  templatePath?: string;
  runReviewFn?: typeof runReview;
};

export async function runCli(
  argv: string[],
  io: CliIo = {
    stdout: (msg) => console.log(msg),
    stderr: (msg) => console.error(msg),
  },
): Promise<0 | 1 | 2> {
  const jsonRequested = argv.includes('--json');

  let parsed;
  try {
    parsed = parseCliArgs(argv, io.env);
  } catch (error) {
    if (jsonRequested) {
      io.stdout(formatJsonError(error));
      return 2;
    }
    if (error instanceof CliUsageError) {
      io.stderr(`Error: ${error.message}`);
      io.stderr('Run "ui-review-kit --help" for usage.');
      return 2;
    }
    io.stderr(`Error: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }

  if (parsed.kind === 'help') {
    io.stdout(formatHelp());
    return 0;
  }

  if (parsed.kind === 'version') {
    io.stdout(formatVersion());
    return 0;
  }

  try {
    const templateHtml = loadViewerTemplate(io.templatePath);
    const executeReview = io.runReviewFn ?? runReview;
    const report = await executeReview({
      baseUrl: parsed.baseUrl,
      headUrl: parsed.headUrl,
      routes: parsed.routes,
      viewports: parsed.viewports,
      timeoutMs: parsed.timeoutMs,
    });

    const cwd = io.env?.cwd ?? process.cwd();
    const outDir = path.resolve(cwd, parsed.outDir);
    mkdirSync(outDir, { recursive: true });

    const imagePaths = writeReportImages(report, outDir);
    const reportJsonPath = path.join(outDir, 'report.json');
    const reportHtmlPath = path.join(outDir, 'report.html');

    writeFileSync(reportJsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    const renderedHtml = renderReportHtml(templateHtml, report);
    writeFileSync(reportHtmlPath, renderedHtml, 'utf8');

    let markdownSummaryPath: string | undefined;
    if (parsed.markdownOut !== undefined) {
      markdownSummaryPath = path.resolve(cwd, parsed.markdownOut);
      mkdirSync(path.dirname(markdownSummaryPath), { recursive: true });
      writeFileSync(markdownSummaryPath, renderMarkdownSummary(report), 'utf8');
    }

    const exitCode = determineExitCode(report.summary, parsed.failOn);

    if (parsed.json) {
      io.stdout(
        formatJsonSummary(
          report,
          reportJsonPath,
          reportHtmlPath,
          exitCode,
          imagePaths,
          markdownSummaryPath,
        ),
      );
    } else {
      io.stdout(formatTerminalSummary(report, reportJsonPath, reportHtmlPath, markdownSummaryPath));
    }

    if (parsed.open) {
      openReportInBrowser(reportHtmlPath);
    }

    return exitCode;
  } catch (error) {
    if (parsed.json) {
      io.stdout(formatJsonError(error));
      return 2;
    }
    io.stderr(`Error: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
}

function isDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    const resolvedEntry = realpathSync(entry);
    const resolvedModule = realpathSync(new URL(import.meta.url));
    return pathToFileURL(resolvedEntry).href === pathToFileURL(resolvedModule).href;
  } catch {
    return import.meta.url === pathToFileURL(entry).href;
  }
}

if (isDirectExecution()) {
  void runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}

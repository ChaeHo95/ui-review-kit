import { serveReport } from './report-http.js';
import { runHistory } from './history.js';
import { runScenario } from './scenario.js';
import { runAudit } from './audit.js';
import { runDoctor } from './doctor.js';
import { runInit } from './init.js';
import { spawn } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_CONCURRENCY,
  NO_PIXEL_DIFFERENCES,
  SCHEMA_VERSION,
  isCountedConsoleError,
  runInspect,
  runReview,
  type InspectReport,
  type InspectSummary,
  type ReviewReport,
  type ReviewSummary,
} from '@ui-review-kit/core';
import { addCaptureWarnings, withGitWorktreeServers } from './git-worktree.js';
import { buildAgentJsonSummary, buildInspectJsonSummary, formatJsonError } from './json-output.js';
import { startMcpStdioServer } from './mcp-server.js';
import { assertOutputFile, assertOutputFolder } from './output-folder.js';
import {
  CliUsageError,
  parseCliArgs,
  type FailOnMode,
  type InspectFailOnMode,
  type ParseArgsEnv,
  type ParsedGitRefArgs,
  type ParsedRunArgs,
} from './parse-args.js';
import { embedsImages, loadViewerTemplate } from './render-html.js';
import { renderMarkdownSummary } from './render-markdown.js';
import { writeInspectImages, writeReportImages, type CheckImagePaths } from './write-images.js';

export const CLI_VERSION = '0.11.0';

export function formatVersion(): string {
  return `ui-review-kit v${CLI_VERSION} (schema ${SCHEMA_VERSION})`;
}

export function formatHelp(): string {
  return [
    'Usage: ui-review-kit --base <url> --head <url> [options]',
    '       ui-review-kit --base-ref <ref> --serve-cmd <cmd> [options]',
    '       ui-review-kit audit <url> [--out DIR] [--viewports LIST] [--storage-state FILE]',
    '                           [--fail-on none|accessibility] [--color-scheme light|dark]',
    '                           [--header NAME:VALUE] [--json]',
    '       ui-review-kit inspect <url> [options]',
    '       ui-review-kit scenario FILE --out DIR [--color-scheme light|dark]',
    '       ui-review-kit history OLD.json NEW.json [MORE.json...]',
    '       ui-review-kit mcp-http REPORT.json --port PORT',
    '       ui-review-kit mcp',
    '       ui-review-kit init [--config] [--skill] [--mcp] [--force] [--json]',
    '       ui-review-kit doctor [--json]',
    'Alias: urk',
    '',
    'Subcommands:',
    '  init                     Create the config file, install the agent guide and print an MCP client entry.',
    '                           Flags select single steps. Existing files stay unless --force is set.',
    '  doctor                   Check Node.js, Chromium, the config file and the agent guide.',
    '                           Exit code 0 means ready, 1 warnings, 2 errors.',
    '  audit <url>              Check accessibility with axe and review design observations.',
    '  mcp-http FILE --port N   Share a saved report on loopback. Set UI_REVIEW_KIT_MCP_TOKEN.',
    '  history FILE FILE ...    Compare saved reports in argument order and print JSON trends.',
    '  scenario FILE --out DIR  Compare roles after ordered steps (click, fill, press, hover, visible, hidden). Returns JSON.',
    '  inspect <url>            Inspect a single running URL without a base server',
    '  mcp                      Start the STDIO MCP server (inspect_url, compare_urls, compare_git_ref, get_visual_diff,',
    '                           audit_url, run_scenario, compare_history)',
    '                           UI_REVIEW_KIT_MCP_MAX_IMAGE_FRAME_BYTES sets the image frame limit (default 10485760).',
    '',
    'Options:',
    '  --base <url>             Base environment URL (http:// or https://, required unless set in config or --base-ref)',
    '  --head <url>             Head environment URL (http:// or https://, required unless set in config or --base-ref)',
    '  --base-ref <ref>         Base git ref to compare against the working tree via a temporary git worktree',
    '  --serve-cmd <cmd>        Shell command to start base/head servers for --base-ref (supports PORT and {port})',
    '  --base-setup-cmd <cmd>   Optional setup command run inside the temporary base worktree before serving',
    '  --ready-path <path>      HTTP path polled until local servers respond 2xx-4xx (default: /)',
    '  --ready-timeout <ms>     Local server startup timeout in ms (default: 30000)',
    '  --url <url>              Target URL for the inspect subcommand',
    '  --routes <list>          Comma-separated paths below the URL (default: the page that the URL names)',
    '  --crawl                  Discover same-origin links automatically starting from --routes',
    '  --no-crawl               Check only the listed routes, even if config enables crawling',
    '  --max-routes <n>         Maximum routes to collect when --crawl is enabled (default: 10)',
    '  --scroll-page            Scroll each page to the bottom before capture to load scroll-triggered content',
    '  --no-scroll-page         Capture without scrolling, even if config enables it',
    '  --color-scheme <scheme>  Color scheme the pages render: light or dark (default: light)',
    '  --viewports <list>       Comma-separated viewports: desktop, mobile, WxH, or name:WxH (default: desktop,mobile)',
    '  --out <dir>              Output directory for reports and PNG screenshots (default: .ui-review-kit)',
    '  --markdown-out <path>    Write a Markdown summary file for pull request comments',
    '  --fail-on <mode>         Exit 1 policy: none, regressions, visual (inspect: none, regressions)',
    '  --mask <selectors>       Comma-separated CSS selectors to mask during screenshot capture',
    '  --storage-state <path>   Path to Playwright storageState JSON file for authenticated pages',
    '  --header <Name:Value>    Extra HTTP header sent on every request (repeatable)',
    '  --concurrency <n>        Max concurrent route/viewport checks (default: 2). A comparison\n                           loads base and head together. Use 1 for one page at a time.',
    '  --visual-min-region-pixels <n>  Pixels at which one dense changed region or one repeated\n                           faint color change counts as a visual change (default: 100,\n                           0 = diff ratio only; compare only)',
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

export function determineInspectExitCode(
  summary: InspectSummary,
  failOn: InspectFailOnMode,
): 0 | 1 {
  if (failOn === 'none') {
    return 0;
  }
  return summary.status === 'fail' ? 1 : 0;
}

// A screenshot that misses part of the page must not look like a clean result.
function formatCaptureWarnings(
  results: Array<{ route: string; viewport: string; captureWarnings?: string[] }>,
): string[] {
  const lines: string[] = [];
  for (const result of results) {
    for (const warning of result.captureWarnings ?? []) {
      lines.push(`  ${result.route} [${result.viewport}] ${warning}`);
    }
  }
  return lines.length > 0 ? ['', 'Capture warnings:', ...lines] : [];
}

export function formatTerminalSummary(
  report: ReviewReport,
  reportJsonPath: string,
  reportHtmlPath: string,
  markdownSummaryPath?: string,
  failOn: FailOnMode = 'regressions',
): string {
  const { summary } = report;
  const lines = [
    `ui-review-kit summary: ${summary.status.toUpperCase()}`,
    `Policy: ${failOn} | Exit code: ${determineExitCode(summary, failOn)}`,
    `Base: ${report.baseUrl}`,
    `Head: ${report.headUrl}`,
    ...(report.colorScheme === 'dark' ? ['Color scheme: dark'] : []),
    `Checks: ${summary.totalChecks} | Visual changes: ${summary.visualChanges} | Console errors: ${summary.newConsoleErrors} | Layout issues: ${summary.newLayoutIssues} | Network regressions: ${summary.networkRegressions}`,
    '',
    'Route checks:',
  ];

  for (const result of report.results) {
    const diffPct = `${(result.screenshots.diffRatio * 100).toFixed(2)}%`;
    const netRegressions = result.networkDiff.statusChanged.filter((c) => c.isRegression).length;
    lines.push(
      `  ${result.route} [${result.viewport}] diff=${diffPct} layout=${result.newLayoutIssues.length} console=${result.newConsoleIssues.filter(isCountedConsoleError).length} netReg=${netRegressions}`,
    );
    // One plain sentence says what the numbers mean for a check that has any pixel difference.
    const { summary: explanation } = result.screenshots;
    if (explanation && explanation !== NO_PIXEL_DIFFERENCES) {
      lines.push(`    ${explanation}`);
    }
  }
  lines.push(...formatCaptureWarnings(report.results));

  lines.push('');
  lines.push(`JSON report: ${reportJsonPath}`);
  lines.push(
    `HTML report: ${reportHtmlPath}${embedsImages(report) ? '' : ' (keep it next to images/, its screenshots are too large to embed)'}`,
  );
  if (markdownSummaryPath !== undefined) {
    lines.push(`Markdown summary: ${markdownSummaryPath}`);
  }

  return lines.join('\n');
}

export function formatInspectTerminalSummary(
  report: InspectReport,
  screenshotPaths: string[],
): string {
  const { summary } = report;
  const lines = [
    `ui-review-kit inspect: ${summary.status.toUpperCase()}`,
    `URL: ${report.url}`,
    ...(report.colorScheme === 'dark' ? ['Color scheme: dark'] : []),
    `Checks: ${summary.totalChecks} | Layout issues: ${summary.layoutIssues} | Console errors: ${summary.consoleErrors} | Network errors: ${summary.networkErrors}`,
    '',
    'Route checks:',
  ];

  for (let i = 0; i < report.results.length; i += 1) {
    const result = report.results[i];
    if (!result) {
      continue;
    }
    const consoleErrors = result.consoleIssues.filter(isCountedConsoleError).length;
    const screenshot = screenshotPaths[i] ?? '';
    lines.push(
      `  ${result.route} [${result.viewport}] status=${result.status} layout=${result.layoutIssues.length} console=${consoleErrors} netErr=${result.failedRequests.length} screenshot=${screenshot}`,
    );
  }
  lines.push(...formatCaptureWarnings(report.results));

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

export function formatInspectJsonSummary(
  report: InspectReport,
  exitCode: 0 | 1,
  screenshotPaths: string[],
): string {
  return JSON.stringify(buildInspectJsonSummary(report, exitCode, screenshotPaths));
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
  runInspectFn?: typeof runInspect;
};

export async function runCli(
  argv: string[],
  io: CliIo = {
    stdout: (msg) => console.log(msg),
    stderr: (msg) => console.error(msg),
  },
): Promise<0 | 1 | 2> {
  try {
    return await runCommand(argv, io);
  } catch (error) {
    // Exit code 1 means a failed policy, so an unexpected error has to end with 2.
    const [command = ''] = argv;
    const message = error instanceof Error ? error.message : String(error);
    const json = command === 'scenario' || command === 'history' || argv.includes('--json');
    if (!json) io.stderr(`Error: ${message}`);
    else if (Object.hasOwn(COMMANDS, command))
      io.stdout(JSON.stringify({ exitCode: 2, error: message }));
    else io.stdout(formatJsonError(error));
    return 2;
  }
}

/** Commands that read their own arguments. The others share the options of a comparison. */
const COMMANDS: Record<string, (args: string[], io: CliIo) => Promise<0 | 1 | 2> | 0 | 1 | 2> = {
  'mcp-http': (args, io) => serveReport(['mcp-http', ...args], io, CLI_VERSION),
  history: runHistory,
  scenario: (args, io) => runScenario(['scenario', ...args], io, runCli),
  audit: runAudit,
  doctor: (args, io) => runDoctor(args, io, CLI_VERSION),
  init: (args, io) => runInit(args, io, CLI_VERSION),
};

async function runCommand(argv: string[], io: CliIo): Promise<0 | 1 | 2> {
  const [command = '', ...rest] = argv;
  if (Object.hasOwn(COMMANDS, command)) {
    if (rest.length === 1 && (rest[0] === '--help' || rest[0] === '-h')) {
      io.stdout(formatHelp());
      return 0;
    }
    return (COMMANDS[command] as (typeof COMMANDS)[string])(rest, io);
  }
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

  const cwd = io.env?.cwd ?? process.cwd();

  if (parsed.kind === 'mcp') {
    try {
      await startMcpStdioServer({
        cwd,
        version: CLI_VERSION,
        ...(io.templatePath !== undefined ? { templatePath: io.templatePath } : {}),
        ...(io.runInspectFn !== undefined ? { runInspectFn: io.runInspectFn } : {}),
        ...(io.runReviewFn !== undefined ? { runReviewFn: io.runReviewFn } : {}),
      });
      return 0;
    } catch (error) {
      io.stderr(`Error: ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
  }

  if (parsed.kind === 'inspect') {
    try {
      const outDir = path.resolve(cwd, parsed.outDir);
      assertOutputFolder(outDir);
      const executeInspect = io.runInspectFn ?? runInspect;
      const report = await executeInspect({
        url: parsed.url,
        ...(parsed.routes !== undefined ? { routes: parsed.routes } : {}),
        ...(parsed.crawl ? { crawl: true } : {}),
        ...(parsed.scrollPage ? { scrollPage: true } : {}),
        ...(parsed.colorScheme ? { colorScheme: parsed.colorScheme } : {}),
        ...(parsed.maxRoutes !== undefined ? { maxRoutes: parsed.maxRoutes } : {}),
        viewports: parsed.viewports,
        timeoutMs: parsed.timeoutMs,
        concurrency: parsed.concurrency,
        ...(parsed.mask !== undefined ? { mask: parsed.mask } : {}),
        ...(parsed.storageState !== undefined ? { storageState: parsed.storageState } : {}),
        ...(parsed.headers !== undefined ? { headers: parsed.headers } : {}),
      });

      mkdirSync(outDir, { recursive: true });
      const screenshotPaths = writeInspectImages(report, outDir);
      const exitCode = determineInspectExitCode(report.summary, parsed.failOn);

      if (parsed.json) {
        io.stdout(formatInspectJsonSummary(report, exitCode, screenshotPaths));
      } else {
        io.stdout(formatInspectTerminalSummary(report, screenshotPaths));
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

  const runCompareWithUrls = async (
    baseUrl: string,
    headUrl: string,
    compareArgs: ParsedRunArgs | ParsedGitRefArgs,
    warnings?: string[],
  ): Promise<0 | 1> => {
    const templateHtml = loadViewerTemplate(io.templatePath);
    const executeReview = io.runReviewFn ?? runReview;
    const report = await executeReview({
      baseUrl,
      headUrl,
      ...(compareArgs.routes !== undefined ? { routes: compareArgs.routes } : {}),
      ...(compareArgs.crawl ? { crawl: true } : {}),
      ...(compareArgs.scrollPage ? { scrollPage: true } : {}),
      ...(compareArgs.colorScheme ? { colorScheme: compareArgs.colorScheme } : {}),
      ...(compareArgs.maxRoutes !== undefined ? { maxRoutes: compareArgs.maxRoutes } : {}),
      viewports: compareArgs.viewports,
      timeoutMs: compareArgs.timeoutMs,
      concurrency: compareArgs.concurrency ?? DEFAULT_CONCURRENCY,
      ...(compareArgs.visualMinRegionPixels !== undefined
        ? { visualMinRegionPixels: compareArgs.visualMinRegionPixels }
        : {}),
      ...(compareArgs.mask !== undefined ? { mask: compareArgs.mask } : {}),
      ...(compareArgs.storageState !== undefined ? { storageState: compareArgs.storageState } : {}),
      ...(compareArgs.headers !== undefined ? { headers: compareArgs.headers } : {}),
    });
    addCaptureWarnings(report, warnings);

    const outDir = path.resolve(cwd, compareArgs.outDir);
    mkdirSync(outDir, { recursive: true });

    const imagePaths = writeReportImages(report, outDir, {
      templateHtml,
      failOn: compareArgs.failOn,
    });
    const reportJsonPath = path.join(outDir, 'report.json');
    const reportHtmlPath = path.join(outDir, 'report.html');

    let markdownSummaryPath: string | undefined;
    if (compareArgs.markdownOut !== undefined) {
      markdownSummaryPath = path.resolve(cwd, compareArgs.markdownOut);
      mkdirSync(path.dirname(markdownSummaryPath), { recursive: true });
      writeFileSync(
        markdownSummaryPath,
        renderMarkdownSummary(
          report,
          compareArgs.failOn,
          determineExitCode(report.summary, compareArgs.failOn),
        ),
        'utf8',
      );
    }

    const exitCode = determineExitCode(report.summary, compareArgs.failOn);

    if (compareArgs.json) {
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
      io.stdout(
        formatTerminalSummary(
          report,
          reportJsonPath,
          reportHtmlPath,
          markdownSummaryPath,
          compareArgs.failOn,
        ),
      );
    }

    if (compareArgs.open) {
      openReportInBrowser(reportHtmlPath);
    }

    return exitCode;
  };

  try {
    assertOutputFolder(path.resolve(cwd, parsed.outDir));
    if (parsed.markdownOut !== undefined) assertOutputFile(path.resolve(cwd, parsed.markdownOut));
    if (parsed.kind === 'git-ref') {
      return await withGitWorktreeServers(
        {
          cwd,
          baseRef: parsed.baseRef,
          serveCmd: parsed.serveCmd,
          ...(parsed.baseSetupCmd !== undefined ? { baseSetupCmd: parsed.baseSetupCmd } : {}),
          readyPath: parsed.readyPath,
          readyTimeoutMs: parsed.readyTimeoutMs,
        },
        ({ baseUrl, headUrl, warnings }) => runCompareWithUrls(baseUrl, headUrl, parsed, warnings),
      );
    }

    return await runCompareWithUrls(parsed.baseUrl, parsed.headUrl, parsed);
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

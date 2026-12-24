import {
  chromiumInstallCommand,
  DEFAULT_VISUAL_THRESHOLD,
  isCountedConsoleError,
  isVisualChange,
  type ColorChange,
  type ConsoleIssue,
  type DiffRegion,
  type InspectReport,
  type InspectSummary,
  type LayoutIssue,
  type ReviewReport,
  type ReviewSummary,
  type RouteDiffResult,
  type VerticalShift,
  type ViewportName,
  type VisualChangeReason,
} from '@ui-review-kit/core';
import { ConfigError } from './config.js';
import { ServerStartError } from './git-worktree.js';
import { CliUsageError } from './parse-args.js';
import { embedsImages } from './render-html.js';
import type { CheckImagePaths } from './write-images.js';

export type CliErrorCode =
  | 'INVALID_ARGS'
  | 'CONFIG_ERROR'
  | 'BROWSER_MISSING'
  | 'NAVIGATION_FAILED'
  | 'SERVER_START_FAILED'
  | 'RUNTIME_ERROR';

export type AgentJsonError = {
  ok: false;
  exitCode: 2;
  error: {
    code: CliErrorCode;
    message: string;
    hint: string;
  };
};

export type AgentHorizontalOverflow = {
  scrollWidth: number;
  innerWidth: number;
  offendingSelectors: string[];
  /** What was measured, one sentence for each entry of `offendingSelectors`. */
  details?: string[];
};

export type AgentConsoleEntry = {
  source: ConsoleIssue['source'];
  level: ConsoleIssue['level'];
  message: string;
};

export type AgentCheckEvidence = {
  route: string;
  viewport: ViewportName;
  status: 'pass' | 'warn' | 'fail';
  visual: {
    changed: boolean;
    diffPixels: number;
    diffRatio: number;
    overlapDiffPixels: number;
    overlapDiffRatio: number;
    paddingDiffPixels: number;
    baseDimensions: { width: number; height: number };
    headDimensions: { width: number; height: number };
    /** Size of the diff mask: the union of the base and head screenshots, aligned top-left. */
    canvas: { width: number; height: number };
    /** Bounding boxes of changed pixel clusters in canvas pixels, top to bottom. */
    regions: DiffRegion[];
    regionCount: number;
    maxRegionPixels: number;
    /** Present when most of the overlap diff is content that only moved vertically. */
    verticalShift?: VerticalShift;
    /** Recolored areas, largest first, such as `#ffffff` to `#f3f4f6`. Moved content is left out. */
    colorChanges?: ColorChange[];
    /** Pixels excluded from the comparison by mask selectors. */
    ignoredPixels?: number;
    /** Why `changed` is true: `ratio`, `region` or `size`. Empty when it is false. */
    changeReasons?: VisualChangeReason[];
    /** What differs, in plain words. The report viewer shows the same sentence. */
    summary?: string;
    images: CheckImagePaths;
  };
  captureWarnings?: string[];
  layout: {
    horizontalOverflow: AgentHorizontalOverflow | null;
    brokenImages: string[];
  };
  console: AgentConsoleEntry[];
  network: {
    regressions: Array<{
      method: string;
      pathname: string;
      baseStatus: number;
      headStatus: number;
    }>;
    added: Array<{
      method: string;
      pathname: string;
      status: number;
    }>;
    removed: Array<{
      method: string;
      pathname: string;
      status: number;
    }>;
    responseKeysChanged: Array<{
      method: string;
      pathname: string;
      addedKeys: string[];
      removedKeys: string[];
    }>;
  };
};

export type AgentJsonSummary = {
  ok: boolean;
  exitCode: 0 | 1;
  schemaVersion: ReviewReport['schemaVersion'];
  createdAt: string;
  baseUrl: string;
  headUrl: string;
  colorScheme?: ReviewReport['colorScheme'];
  summary: ReviewSummary;
  reportJsonPath: string;
  reportHtmlPath: string;
  markdownSummaryPath?: string;
  /** What to do with this result, most urgent first. Written for an agent that reads only this object. */
  nextSteps: string[];
  results: Array<{
    route: string;
    viewport: ViewportName;
    diffPixels: number;
    diffRatio: number;
    newLayoutIssues: number;
    newConsoleIssues: number;
    networkRegressions: number;
  }>;
  checks: AgentCheckEvidence[];
};

export type AgentInspectCheck = {
  route: string;
  viewport: ViewportName;
  status: 'pass' | 'fail';
  screenshotPath: string;
  captureWarnings?: string[];
  layout: {
    horizontalOverflow: AgentHorizontalOverflow | null;
    brokenImages: string[];
  };
  console: AgentConsoleEntry[];
  network: {
    failed: Array<{
      method: string;
      pathname: string;
      status: number;
    }>;
  };
};

export type AgentInspectJsonSummary = {
  ok: boolean;
  exitCode: 0 | 1;
  mode: 'inspect';
  url: string;
  colorScheme?: InspectReport['colorScheme'];
  summary: InspectSummary;
  /** What to do with this result, most urgent first. */
  nextSteps: string[];
  checks: AgentInspectCheck[];
};

function getCheckStatus(
  result: RouteDiffResult,
  visualThreshold: number,
): 'pass' | 'warn' | 'fail' {
  const countedConsole = result.newConsoleIssues.filter(isCountedConsoleError).length;
  const networkRegressions = result.networkDiff.statusChanged.filter(
    (change) => change.isRegression,
  ).length;

  if (result.newLayoutIssues.length > 0 || countedConsole > 0 || networkRegressions > 0) {
    return 'fail';
  }

  const hasStructuralNetworkChange =
    result.networkDiff.added.length > 0 ||
    result.networkDiff.removed.length > 0 ||
    result.networkDiff.responseKeysChanged.length > 0;

  if (isVisualChange(result.screenshots, visualThreshold) || hasStructuralNetworkChange) {
    return 'warn';
  }

  return 'pass';
}

const listChecks = (checks: Array<{ route: string; viewport: string }>): string => {
  const names = checks.slice(0, 3).map((check) => `${check.route} [${check.viewport}]`);
  return checks.length > 3 ? `${names.join(', ')} and ${checks.length - 3} more` : names.join(', ');
};

function coverageSteps(checks: (AgentCheckEvidence | AgentInspectCheck)[]): string[] {
  const partial = checks.filter((check) => check.captureWarnings?.length);
  return partial.length
    ? [
        `Review captureWarnings for ${listChecks(partial)}. Confirm the expected screen and coverage before you edit code or accept the result.`,
      ]
    : [];
}

/** Turns the evidence into ordered instructions, so a reader does not have to infer the workflow. */
export function buildNextSteps(
  checks: AgentCheckEvidence[],
  exitCode: 0 | 1,
  wrongStatus: Array<{ route: string; viewport: string }> = [],
): string[] {
  const steps = coverageSteps(checks);
  if (wrongStatus.length > 0) {
    steps.push(
      `Check the HTTP status of ${listChecks(wrongStatus)}. A build did not answer with the expected one.`,
    );
  }
  const failed = checks.filter((check) => check.status === 'fail');
  if (failed.length > 0) {
    steps.push(
      `Fix ${failed.length === 1 ? 'the failing check' : `${failed.length} failing checks`}${steps.length ? '' : ' first'}: ${listChecks(failed)}. Each check lists its cause under layout, console and network.regressions.`,
    );
  }
  const visual = checks.filter((check) => check.visual.changed);
  if (visual.length > 0) {
    const hints = [
      `Review ${listChecks(visual)} via visual.summary and visual.images.diff or get_visual_diff (kind "overlay").`,
    ];
    if (visual.some((check) => check.visual.paddingDiffPixels > 0)) {
      hints.push('Use region "size" for size changes.');
    }
    if (visual.some((check) => check.visual.regions.length > 0)) {
      hints.push('Use a visual.regions index for region.');
    }
    steps.push(hints.join(' '));
  }
  const network = checks.filter(
    (check) =>
      check.network.added.length ||
      check.network.removed.length ||
      check.network.responseKeysChanged.length,
  );
  if (network.length)
    steps.push(
      `Review network changes for ${listChecks(network)}. Check the added and removed requests and response keys.`,
    );
  if (steps.length === 0) {
    return ['No action needed: no check has a regression or a visual change.'];
  }
  steps.push(
    exitCode === 0 && wrongStatus.length === 0
      ? visual.length
        ? 'The run passed its policy (exit code 0). Visual changes still need a decision: intended or not.'
        : 'The run passed its policy (exit code 0).'
      : failed.length > 0 || wrongStatus.length > 0
        ? 'After the fix, rerun the same check in a fresh output directory. Exit code 0 means the policy passed.'
        : 'Visual policy failed (exit 1). After a fix, rerun in a fresh output directory. Ask a person to approve intended changes.',
  );
  return steps;
}

function parseOverflowMetrics(
  issues: LayoutIssue[],
  fallbackInnerWidth: number,
): AgentHorizontalOverflow | null {
  const overflowIssues = issues.filter((issue) => issue.type === 'horizontal-overflow');
  if (overflowIssues.length === 0) {
    return null;
  }

  let scrollWidth = fallbackInnerWidth;
  let innerWidth = fallbackInnerWidth;
  const offendingSelectors: string[] = [];

  for (const issue of overflowIssues) {
    offendingSelectors.push(issue.selector);
    const scrollMatch = /scrollWidth=(\d+)px|scrollWidth \((\d+)px\)/.exec(issue.detail);
    if (scrollMatch) {
      const parsed = Number.parseInt(scrollMatch[1] ?? scrollMatch[2] ?? '', 10);
      if (Number.isFinite(parsed) && parsed > scrollWidth) {
        scrollWidth = parsed;
      }
    }
    const viewportMatch = /viewport width \((\d+)px/.exec(issue.detail);
    if (viewportMatch) {
      const parsed = Number.parseInt(viewportMatch[1] ?? '', 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        innerWidth = parsed;
      }
    }
  }

  return {
    scrollWidth,
    innerWidth,
    offendingSelectors,
    details: overflowIssues.map((issue) => issue.detail),
  };
}

function extractBrokenImageSources(issues: LayoutIssue[]): string[] {
  return issues
    .filter((issue) => issue.type === 'broken-image')
    .map((issue) => issue.detail.replace(/^Broken image:\s*/, ''));
}

export function buildAgentJsonSummary(
  report: ReviewReport,
  reportJsonPath: string,
  reportHtmlPath: string,
  exitCode: 0 | 1,
  imagePaths: CheckImagePaths[],
  markdownSummaryPath?: string,
): AgentJsonSummary {
  const viewportWidths = new Map<ViewportName, number>(
    report.viewports.map((preset) => [preset.name, preset.width]),
  );

  const checks: AgentCheckEvidence[] = report.results.map((result, index) => {
    const images = imagePaths[index] ?? { base: '', head: '', diff: '' };
    const { screenshots } = result;
    const fallbackWidth =
      viewportWidths.get(result.viewport) ?? (result.viewport === 'mobile' ? 375 : 1440);

    return {
      route: result.route,
      viewport: result.viewport,
      status: getCheckStatus(result, report.visualThreshold ?? DEFAULT_VISUAL_THRESHOLD),
      visual: {
        changed: isVisualChange(screenshots, report.visualThreshold ?? DEFAULT_VISUAL_THRESHOLD),
        diffPixels: screenshots.diffPixels,
        diffRatio: screenshots.diffRatio,
        overlapDiffPixels: screenshots.overlapDiffPixels ?? screenshots.diffPixels,
        overlapDiffRatio: screenshots.overlapDiffRatio ?? screenshots.diffRatio,
        paddingDiffPixels: screenshots.paddingDiffPixels ?? 0,
        baseDimensions: {
          width: screenshots.baseWidth ?? screenshots.width,
          height: screenshots.baseHeight ?? screenshots.height,
        },
        headDimensions: {
          width: screenshots.headWidth ?? screenshots.width,
          height: screenshots.headHeight ?? screenshots.height,
        },
        canvas: { width: screenshots.width, height: screenshots.height },
        regions: screenshots.regions ?? [],
        regionCount: screenshots.regionCount ?? screenshots.regions?.length ?? 0,
        maxRegionPixels: screenshots.maxRegionPixels ?? 0,
        ...(screenshots.verticalShift ? { verticalShift: screenshots.verticalShift } : {}),
        ...(screenshots.colorChanges ? { colorChanges: screenshots.colorChanges } : {}),
        ...(screenshots.ignoredPixels ? { ignoredPixels: screenshots.ignoredPixels } : {}),
        ...(screenshots.changeReasons ? { changeReasons: screenshots.changeReasons } : {}),
        ...(screenshots.summary ? { summary: screenshots.summary } : {}),
        images,
      },
      ...(result.captureWarnings && result.captureWarnings.length > 0
        ? { captureWarnings: result.captureWarnings }
        : {}),
      layout: {
        horizontalOverflow: parseOverflowMetrics(result.newLayoutIssues, fallbackWidth),
        brokenImages: extractBrokenImageSources(result.newLayoutIssues),
      },
      console: result.newConsoleIssues.filter(isCountedConsoleError).map((issue) => ({
        source: issue.source,
        level: issue.level,
        message: issue.message,
      })),
      network: {
        regressions: result.networkDiff.statusChanged
          .filter((change) => change.isRegression)
          .map((change) => ({
            method: change.method,
            pathname: change.path,
            baseStatus: change.baseStatus,
            headStatus: change.headStatus,
          })),
        added: result.networkDiff.added.map((req) => ({
          method: req.method,
          pathname: req.path,
          status: req.status,
        })),
        removed: result.networkDiff.removed.map((req) => ({
          method: req.method,
          pathname: req.path,
          status: req.status,
        })),
        responseKeysChanged: result.networkDiff.responseKeysChanged.map((change) => ({
          method: change.method,
          pathname: change.path,
          addedKeys: change.addedKeys,
          removedKeys: change.removedKeys,
        })),
      },
    };
  });

  return {
    ok: exitCode === 0,
    exitCode,
    schemaVersion: report.schemaVersion,
    createdAt: report.createdAt,
    baseUrl: report.baseUrl,
    headUrl: report.headUrl,
    ...(report.colorScheme ? { colorScheme: report.colorScheme } : {}),
    summary: report.summary,
    reportJsonPath,
    reportHtmlPath,
    ...(markdownSummaryPath !== undefined ? { markdownSummaryPath } : {}),
    nextSteps: [
      ...buildNextSteps(
        checks,
        exitCode,
        report.results.filter(
          ({ documentStatus: status }) =>
            status && (status.base !== status.expected || status.head !== status.expected),
        ),
      ),
      ...(embedsImages(report)
        ? []
        : [
            'Share the whole output directory. report.html loads its large screenshots from images/.',
          ]),
    ],
    results: report.results.map((result) => ({
      route: result.route,
      viewport: result.viewport,
      diffPixels: result.screenshots.diffPixels,
      diffRatio: result.screenshots.diffRatio,
      newLayoutIssues: result.newLayoutIssues.length,
      newConsoleIssues: result.newConsoleIssues.length,
      networkRegressions: result.networkDiff.statusChanged.filter((c) => c.isRegression).length,
    })),
    checks,
  };
}

function buildInspectNextSteps(checks: AgentInspectCheck[]): string[] {
  const failed = checks.filter((check) => check.status === 'fail');
  const steps = coverageSteps(checks);
  if (failed.length > 0) {
    const names = failed.slice(0, 3).map((check) => `${check.route} [${check.viewport}]`);
    const more = failed.length > 3 ? ` and ${failed.length - 3} more` : '';
    steps.push(
      `Fix ${failed.length === 1 ? 'the failing check' : `${failed.length} failing checks`}: ${names.join(', ')}${more}. Each check lists its cause under layout, console and network.failed, and screenshotPath shows the page.`,
      'After the fix, rerun the same check in a fresh output directory. Exit code 0 means the policy passed.',
    );
  }
  return steps.length > 0 ? steps : ['No action needed: no check has an issue.'];
}

export function buildInspectJsonSummary(
  report: InspectReport,
  exitCode: 0 | 1,
  screenshotPaths: string[],
): AgentInspectJsonSummary {
  const viewportWidths = new Map<ViewportName, number>(
    report.viewports.map((preset) => [preset.name, preset.width]),
  );

  const checks: AgentInspectCheck[] = report.results.map((result, index) => {
    const fallbackWidth =
      viewportWidths.get(result.viewport) ?? (result.viewport === 'mobile' ? 375 : 1440);

    return {
      route: result.route,
      viewport: result.viewport,
      status: result.status,
      screenshotPath: screenshotPaths[index] ?? '',
      ...(result.captureWarnings && result.captureWarnings.length > 0
        ? { captureWarnings: result.captureWarnings }
        : {}),
      layout: {
        horizontalOverflow: parseOverflowMetrics(result.layoutIssues, fallbackWidth),
        brokenImages: extractBrokenImageSources(result.layoutIssues),
      },
      console: result.consoleIssues.filter(isCountedConsoleError).map((issue) => ({
        source: issue.source,
        level: issue.level,
        message: issue.message,
      })),
      network: {
        failed: result.failedRequests.map((req) => ({
          method: req.method,
          pathname: req.path,
          status: req.status,
        })),
      },
    };
  });

  return {
    ok: exitCode === 0,
    exitCode,
    mode: 'inspect',
    url: report.url,
    ...(report.colorScheme ? { colorScheme: report.colorScheme } : {}),
    summary: report.summary,
    nextSteps: buildInspectNextSteps(checks),
    checks,
  };
}

const ANSI_COLOR_CODES = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

export function classifyCliError(error: unknown): AgentJsonError {
  // Playwright colors its call log for terminals. A JSON reader gets plain text.
  const message = (error instanceof Error ? error.message : String(error))
    .replace(ANSI_COLOR_CODES, '')
    .trimEnd();

  if (error instanceof CliUsageError) {
    return {
      ok: false,
      exitCode: 2,
      error: {
        code: 'INVALID_ARGS',
        message,
        hint: 'Run "ui-review-kit --help" to check required flags and allowed values.',
      },
    };
  }

  if (error instanceof ConfigError) {
    return {
      ok: false,
      exitCode: 2,
      error: {
        code: 'CONFIG_ERROR',
        message,
        hint: 'Check ui-review-kit.config.json syntax and allowed fields, or pass --no-config to ignore it.',
      },
    };
  }

  if (error instanceof ServerStartError) {
    return {
      ok: false,
      exitCode: 2,
      error: {
        code: 'SERVER_START_FAILED',
        message,
        hint: error.hint,
      },
    };
  }

  if (
    /Playwright Chromium executable is missing|executable (?:doesn't|does not) exist/i.test(message)
  ) {
    return {
      ok: false,
      exitCode: 2,
      error: {
        code: 'BROWSER_MISSING',
        message: 'Playwright Chromium executable is missing.',
        hint: chromiumInstallCommand(),
      },
    };
  }

  if (/^(Failed to launch Playwright Chromium|browserType\.launch)/i.test(message)) {
    return {
      ok: false,
      exitCode: 2,
      error: {
        code: 'RUNTIME_ERROR',
        message,
        hint: 'Check the browser launch error and host dependencies before you retry.',
      },
    };
  }

  if (message.startsWith('Storage state file ')) {
    return {
      ok: false,
      exitCode: 2,
      error: {
        code: 'INVALID_ARGS',
        message,
        hint: 'Sign in with the test account again, save the state with Playwright storageState() and pass that file. Omit the storage state to check the page as a guest.',
      },
    };
  }

  // The page loaded, so the servers are fine: the hint points at the page itself.
  if (message.startsWith('Failed to capture ')) {
    return {
      ok: false,
      exitCode: 2,
      error: {
        code: 'RUNTIME_ERROR',
        message,
        hint: 'The page loaded but could not be captured in time. Open the URL in a browser and look for a web font request that never completes or a script that never finishes, or raise --timeout.',
      },
    };
  }

  if (
    /Failed to navigate to|ERR_CONNECTION_REFUSED|ERR_NAME_NOT_RESOLVED|ECONNREFUSED|Timeout .* exceeded/i.test(
      message,
    )
  ) {
    return {
      ok: false,
      exitCode: 2,
      error: {
        code: 'NAVIGATION_FAILED',
        message,
        hint: 'Verify that both base and head servers are running over http: or https:.',
      },
    };
  }

  return {
    ok: false,
    exitCode: 2,
    error: {
      code: 'RUNTIME_ERROR',
      message,
      hint: 'Inspect the error message or re-run without --json for standard output.',
    },
  };
}

export function formatJsonError(error: unknown): string {
  return JSON.stringify(classifyCliError(error));
}

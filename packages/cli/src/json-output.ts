import {
  DEFAULT_VISUAL_THRESHOLD,
  isCountedConsoleError,
  type ConsoleIssue,
  type InspectReport,
  type InspectSummary,
  type LayoutIssue,
  type ReviewReport,
  type ReviewSummary,
  type RouteDiffResult,
  type ViewportName,
} from '@ui-review-kit/core';
import { ConfigError } from './config.js';
import { ServerStartError } from './git-worktree.js';
import { CliUsageError } from './parse-args.js';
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
    images: CheckImagePaths;
  };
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
  summary: ReviewSummary;
  reportJsonPath: string;
  reportHtmlPath: string;
  markdownSummaryPath?: string;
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
  summary: InspectSummary;
  checks: AgentInspectCheck[];
};

function getCheckStatus(result: RouteDiffResult): 'pass' | 'warn' | 'fail' {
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

  if (result.screenshots.diffRatio > DEFAULT_VISUAL_THRESHOLD || hasStructuralNetworkChange) {
    return 'warn';
  }

  return 'pass';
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
      status: getCheckStatus(result),
      visual: {
        changed: screenshots.diffRatio > DEFAULT_VISUAL_THRESHOLD,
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
        images,
      },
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
    summary: report.summary,
    reportJsonPath,
    reportHtmlPath,
    ...(markdownSummaryPath !== undefined ? { markdownSummaryPath } : {}),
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
    summary: report.summary,
    checks,
  };
}

export function classifyCliError(error: unknown): AgentJsonError {
  const message = error instanceof Error ? error.message : String(error);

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
    /Playwright Chromium browser could not be launched|executable doesn't exist|browserType\.launch/i.test(
      message,
    )
  ) {
    return {
      ok: false,
      exitCode: 2,
      error: {
        code: 'BROWSER_MISSING',
        message,
        hint: 'Install Playwright Chromium with: npx playwright install chromium',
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

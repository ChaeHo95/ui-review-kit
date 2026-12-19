import {
  collectPageSnapshot,
  launchReviewBrowser,
  normalizeRoute,
  resolveRouteUrl,
  validateTargetUrl,
  type CollectPageOptions,
} from './collect.js';
import { DEFAULT_CONCURRENCY, mapWithConcurrency } from './concurrency.js';
import { discoverRoutes } from './crawl.js';
import { isCountedConsoleError } from './diff.js';
import { DEFAULT_TIMEOUT_MS } from './run-review.js';
import type {
  ConsoleIssue,
  InspectCheckResult,
  InspectReport,
  InspectSummary,
  LayoutIssue,
  NetworkRequestSummary,
  ViewportPreset,
} from './types.js';
import { DEFAULT_VIEWPORTS } from './viewports.js';

export type RunInspectOptions = {
  url: string;
  routes?: string[];
  viewports?: ViewportPreset[];
  timeoutMs?: number;
  mask?: string[];
  storageState?: string;
  headers?: Record<string, string>;
  concurrency?: number;
  crawl?: boolean;
  maxRoutes?: number;
};

type InspectTask = {
  route: string;
  viewport: ViewportPreset;
  targetUrl: string;
};

function deduplicateLayoutIssues(issues: LayoutIssue[]): LayoutIssue[] {
  const seen = new Set<string>();
  const unique: LayoutIssue[] = [];
  for (const issue of issues) {
    const key = `${issue.type}:${issue.selector}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(issue);
    }
  }
  return unique;
}

function deduplicateConsoleIssues(issues: ConsoleIssue[]): ConsoleIssue[] {
  const seen = new Set<string>();
  const unique: ConsoleIssue[] = [];
  for (const issue of issues) {
    if (!seen.has(issue.fingerprint)) {
      seen.add(issue.fingerprint);
      unique.push(issue);
    }
  }
  return unique;
}

function collectFailedRequests(requests: NetworkRequestSummary[]): NetworkRequestSummary[] {
  const seen = new Set<string>();
  const failed: NetworkRequestSummary[] = [];
  for (const request of requests) {
    if (request.status < 400) {
      continue;
    }
    const method = request.method.toUpperCase();
    const key = `${method} ${request.path} ${request.status}`;
    if (!seen.has(key)) {
      seen.add(key);
      failed.push({
        method,
        path: request.path,
        status: request.status,
        ...(request.contentType !== undefined ? { contentType: request.contentType } : {}),
        ...(request.responseKeys !== undefined ? { responseKeys: request.responseKeys } : {}),
      });
    }
  }
  return failed;
}

export function computeInspectSummary(results: InspectCheckResult[]): InspectSummary {
  let layoutIssues = 0;
  let consoleErrors = 0;
  let networkErrors = 0;

  for (const result of results) {
    layoutIssues += result.layoutIssues.length;
    consoleErrors += result.consoleIssues.filter(isCountedConsoleError).length;
    networkErrors += result.failedRequests.length;
  }

  const status: InspectSummary['status'] =
    layoutIssues > 0 || consoleErrors > 0 || networkErrors > 0 ? 'fail' : 'pass';

  return {
    totalChecks: results.length,
    layoutIssues,
    consoleErrors,
    networkErrors,
    status,
  };
}

export async function runInspect(options: RunInspectOptions): Promise<InspectReport> {
  const validatedUrl = validateTargetUrl(options.url, 'target');
  const seedRoutes = (options.routes && options.routes.length > 0 ? options.routes : ['/']).map(
    normalizeRoute,
  );
  const viewports: ViewportPreset[] =
    options.viewports && options.viewports.length > 0 ? options.viewports : DEFAULT_VIEWPORTS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;

  const collectOptions: CollectPageOptions = {
    ...(options.mask !== undefined ? { mask: options.mask } : {}),
    ...(options.storageState !== undefined ? { storageState: options.storageState } : {}),
    ...(options.headers !== undefined ? { headers: options.headers } : {}),
  };

  const browser = await launchReviewBrowser();
  let routes = seedRoutes;
  let results: InspectCheckResult[];

  try {
    if (options.crawl) {
      routes = await discoverRoutes(validatedUrl, {
        browser,
        seedRoutes,
        timeoutMs,
        ...(options.maxRoutes !== undefined ? { maxRoutes: options.maxRoutes } : {}),
        ...(options.storageState !== undefined ? { storageState: options.storageState } : {}),
        ...(options.headers !== undefined ? { headers: options.headers } : {}),
      });
    }

    const tasks: InspectTask[] = [];
    for (const route of routes) {
      const targetUrl = resolveRouteUrl(validatedUrl, route);
      for (const viewport of viewports) {
        tasks.push({ route, viewport, targetUrl });
      }
    }

    results = await mapWithConcurrency(tasks, concurrency, async (task) => {
      const snapshot = await collectPageSnapshot(
        browser,
        task.targetUrl,
        task.viewport,
        timeoutMs,
        collectOptions,
      );

      const layoutIssues = deduplicateLayoutIssues(snapshot.layoutIssues);
      const consoleIssues = deduplicateConsoleIssues(snapshot.consoleIssues);
      const failedRequests = collectFailedRequests(snapshot.networkRequests);
      const countedConsoleErrors = consoleIssues.filter(isCountedConsoleError).length;

      const status: InspectCheckResult['status'] =
        layoutIssues.length > 0 || countedConsoleErrors > 0 || failedRequests.length > 0
          ? 'fail'
          : 'pass';

      return {
        route: task.route,
        viewport: task.viewport.name,
        url: task.targetUrl,
        screenshot: snapshot.screenshot,
        layoutIssues,
        consoleIssues,
        failedRequests,
        status,
      };
    });
  } finally {
    await browser.close();
  }

  return {
    schemaVersion: '0.1',
    createdAt: new Date().toISOString(),
    url: validatedUrl,
    routes,
    viewports,
    summary: computeInspectSummary(results),
    results,
  };
}

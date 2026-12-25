import { expiredCookieWarning, otherAddressWarning, readStorageState } from './storage-state.js';
import {
  DEFAULT_COLOR_SCHEME,
  collectPageSnapshot,
  launchReviewBrowser,
  planRoutes,
  resolveRouteUrl,
  splitUrlCredentials,
  validateTargetUrl,
  type CollectPageOptions,
} from './collect.js';
import { DEFAULT_CONCURRENCY, mapWithConcurrency } from './concurrency.js';
import { discoverRoutes } from './crawl.js';
import { diffLayoutIssues, diffConsoleIssues, isCountedConsoleError } from './diff.js';
import { addressRemover } from './own-address.js';
import { DEFAULT_TIMEOUT_MS } from './run-review.js';
import type {
  InspectCheckResult,
  InspectReport,
  InspectSummary,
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
  scrollPage?: boolean;
  colorScheme?: 'light' | 'dark';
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
  const savedState =
    options.storageState === undefined ? undefined : readStorageState(options.storageState);
  const { routes: seedRoutes, siteOf } = planRoutes([validatedUrl], options.routes);
  const site = siteOf(validatedUrl);
  const viewports: ViewportPreset[] =
    options.viewports && options.viewports.length > 0 ? options.viewports : DEFAULT_VIEWPORTS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;

  const collectOptions: CollectPageOptions = {
    ...(options.mask !== undefined ? { mask: options.mask } : {}),
    ...(options.scrollPage ? { scrollPage: true } : {}),
    ...(options.colorScheme ? { colorScheme: options.colorScheme } : {}),
    ...(options.storageState !== undefined ? { storageState: options.storageState } : {}),
    ...(options.headers !== undefined ? { headers: options.headers } : {}),
  };

  const browser = await launchReviewBrowser();
  let routes = seedRoutes;
  const incomplete = new Set<string>();
  let results: InspectCheckResult[];

  try {
    if (options.crawl) {
      routes = await discoverRoutes(site, {
        browser,
        seedRoutes,
        onIncomplete: (route) => incomplete.add(route),
        timeoutMs,
        ...(options.maxRoutes !== undefined ? { maxRoutes: options.maxRoutes } : {}),
        ...(options.storageState !== undefined ? { storageState: options.storageState } : {}),
        ...(options.headers !== undefined ? { headers: options.headers } : {}),
      });
    }

    const tasks: InspectTask[] = [];
    for (const route of routes) {
      const targetUrl = resolveRouteUrl(site, route);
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

      const layoutIssues = diffLayoutIssues([], snapshot.layoutIssues).newLayoutIssues;
      const removeAddress = addressRemover(site, snapshot.capturedUrl);
      const consoleIssues = diffConsoleIssues([], snapshot.consoleIssues, {
        base: removeAddress,
        head: removeAddress,
      }).newConsoleIssues;
      const failedRequests = collectFailedRequests(snapshot.networkRequests);
      const otherAddress = otherAddressWarning(savedState, task.targetUrl);
      if (otherAddress) snapshot.captureWarnings.unshift(otherAddress);
      const expired = expiredCookieWarning(savedState, [task.targetUrl]);
      if (expired) snapshot.captureWarnings.unshift(expired);
      if (incomplete.has(task.route))
        snapshot.captureWarnings.push(
          'Crawl could not collect links on this route. Check the page and list child routes explicitly.',
        );
      const countedConsoleErrors = consoleIssues.filter(isCountedConsoleError).length;

      const status: InspectCheckResult['status'] =
        layoutIssues.length > 0 || countedConsoleErrors > 0 || failedRequests.length > 0
          ? 'fail'
          : 'pass';

      return {
        route: task.route,
        viewport: task.viewport.name,
        url: snapshot.url,
        screenshot: snapshot.screenshot,
        layoutIssues,
        consoleIssues,
        failedRequests,
        ...(snapshot.captureWarnings.length > 0
          ? { captureWarnings: snapshot.captureWarnings }
          : {}),
        status,
      };
    });
  } finally {
    await browser.close();
  }

  return {
    schemaVersion: '0.1',
    createdAt: new Date().toISOString(),
    url: splitUrlCredentials(validatedUrl).url,
    routes,
    viewports,
    colorScheme: options.colorScheme ?? DEFAULT_COLOR_SCHEME,
    summary: computeInspectSummary(results),
    results,
  };
}

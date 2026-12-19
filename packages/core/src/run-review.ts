import {
  collectPageSnapshot,
  launchReviewBrowser,
  normalizeRoute,
  resolveRouteUrl,
  validateTargetUrl,
} from './collect.js';
import {
  computeSummary,
  diffConsoleIssues,
  diffLayoutIssues,
  diffNetworkRequests,
} from './diff.js';
import type { ReviewReport, RouteDiffResult, ViewportPreset } from './types.js';
import { compareScreenshots } from './visual-diff.js';

export const DEFAULT_TIMEOUT_MS = 15000;
export const DEFAULT_VISUAL_THRESHOLD = 0.001;

export type RunReviewOptions = {
  baseUrl: string;
  headUrl: string;
  routes?: string[];
  viewports?: ViewportPreset[];
  timeoutMs?: number;
  visualThreshold?: number;
};

export async function runReview(options: RunReviewOptions): Promise<ReviewReport> {
  const validatedBaseUrl = validateTargetUrl(options.baseUrl, 'base');
  const validatedHeadUrl = validateTargetUrl(options.headUrl, 'head');

  const routes = (options.routes && options.routes.length > 0 ? options.routes : ['/']).map(
    normalizeRoute,
  );
  const viewports: ViewportPreset[] =
    options.viewports && options.viewports.length > 0
      ? options.viewports
      : [
          { name: 'desktop', width: 1440, height: 900 },
          { name: 'mobile', width: 375, height: 812 },
        ];
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const visualThreshold = options.visualThreshold ?? DEFAULT_VISUAL_THRESHOLD;

  const browser = await launchReviewBrowser();
  const results: RouteDiffResult[] = [];

  try {
    for (const route of routes) {
      const routeBaseUrl = resolveRouteUrl(validatedBaseUrl, route);
      const routeHeadUrl = resolveRouteUrl(validatedHeadUrl, route);

      for (const viewport of viewports) {
        const baseSnapshot = await collectPageSnapshot(browser, routeBaseUrl, viewport, timeoutMs);
        const headSnapshot = await collectPageSnapshot(browser, routeHeadUrl, viewport, timeoutMs);

        const screenshots = compareScreenshots(baseSnapshot.screenshot, headSnapshot.screenshot);
        const { newLayoutIssues, existingLayoutIssues } = diffLayoutIssues(
          baseSnapshot.layoutIssues,
          headSnapshot.layoutIssues,
        );
        const { newConsoleIssues, existingConsoleIssues } = diffConsoleIssues(
          baseSnapshot.consoleIssues,
          headSnapshot.consoleIssues,
        );
        const networkDiff = diffNetworkRequests(
          baseSnapshot.networkRequests,
          headSnapshot.networkRequests,
        );

        results.push({
          route,
          viewport: viewport.name,
          baseUrl: routeBaseUrl,
          headUrl: routeHeadUrl,
          screenshots,
          newLayoutIssues,
          existingLayoutIssues,
          newConsoleIssues,
          existingConsoleIssues,
          networkDiff,
        });
      }
    }
  } finally {
    await browser.close();
  }

  const summary = computeSummary(results, visualThreshold);

  return {
    schemaVersion: '0.1',
    createdAt: new Date().toISOString(),
    baseUrl: validatedBaseUrl,
    headUrl: validatedHeadUrl,
    routes,
    viewports,
    summary,
    results,
  };
}

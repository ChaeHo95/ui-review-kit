import { expiredCookieWarning, otherAddressWarning, readStorageState } from './storage-state.js';
import { captureRounds } from './capture-rounds.js';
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
import {
  computeSummary,
  diffConsoleIssues,
  diffLayoutIssues,
  diffNetworkRequests,
  mergeCaptureWarnings,
} from './diff.js';
import { addressRemover } from './own-address.js';
import type { ReviewReport, RouteDiffResult, ViewportPreset } from './types.js';
import { DEFAULT_VIEWPORTS } from './viewports.js';
import {
  DEFAULT_VISUAL_MIN_REGION_PIXELS,
  DEFAULT_VISUAL_THRESHOLD,
  compareScreenshots,
} from './visual-diff.js';

export const DEFAULT_TIMEOUT_MS = 15000;
export { DEFAULT_VISUAL_MIN_REGION_PIXELS, DEFAULT_VISUAL_THRESHOLD };

export type RunReviewOptions = {
  steps?: CollectPageOptions['steps'];
  /** Expected HTTP status of the main document. Adds `documentStatus` to each result. */
  expectedStatus?: number;
  baseUrl: string;
  headUrl: string;
  routes?: string[];
  viewports?: ViewportPreset[];
  timeoutMs?: number;
  visualThreshold?: number;
  /** A check also counts as a visual change when one dense diff region reaches this size. */
  visualMinRegionPixels?: number;
  mask?: string[];
  scrollPage?: boolean;
  colorScheme?: 'light' | 'dark';
  storageState?: string;
  headers?: Record<string, string>;
  /** Checks that run at once. Each loads base and head together, except when this is 1. */
  concurrency?: number;
  crawl?: boolean;
  maxRoutes?: number;
};

type ReviewTask = {
  route: string;
  viewport: ViewportPreset;
  routeBaseUrl: string;
  routeHeadUrl: string;
};

export async function runReview(options: RunReviewOptions): Promise<ReviewReport> {
  const validatedBaseUrl = validateTargetUrl(options.baseUrl, 'base');
  const validatedHeadUrl = validateTargetUrl(options.headUrl, 'head');
  const savedState =
    options.storageState === undefined ? undefined : readStorageState(options.storageState);

  const { routes: seedRoutes, siteOf } = planRoutes(
    [validatedBaseUrl, validatedHeadUrl],
    options.routes,
  );
  const baseSite = siteOf(validatedBaseUrl);
  const headSite = siteOf(validatedHeadUrl);
  const viewports: ViewportPreset[] =
    options.viewports && options.viewports.length > 0 ? options.viewports : DEFAULT_VIEWPORTS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const visualThreshold = options.visualThreshold ?? DEFAULT_VISUAL_THRESHOLD;
  const visualMinRegionPixels = options.visualMinRegionPixels ?? DEFAULT_VISUAL_MIN_REGION_PIXELS;
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  // Both sides load together, which takes half the time. Steps can change data that both sides
  // share, and a concurrency of 1 asks for one page at a time.
  const oneSideAtATime = concurrency === 1 || Boolean(options.steps?.length);

  const collectOptions: CollectPageOptions = {
    ...(options.steps?.length ? { steps: options.steps } : {}),
    ...(options.expectedStatus !== undefined ? { expectedStatus: options.expectedStatus } : {}),
    ...(options.mask !== undefined ? { mask: options.mask } : {}),
    ...(options.scrollPage ? { scrollPage: true } : {}),
    ...(options.colorScheme ? { colorScheme: options.colorScheme } : {}),
    ...(options.storageState !== undefined ? { storageState: options.storageState } : {}),
    ...(options.headers !== undefined ? { headers: options.headers } : {}),
  };

  const browser = await launchReviewBrowser();
  let routes = seedRoutes;
  const incomplete = new Set<string>();
  let results: RouteDiffResult[];

  try {
    if (options.crawl) {
      routes = await discoverRoutes(headSite, {
        browser,
        seedRoutes,
        onIncomplete: (route) => incomplete.add(route),
        timeoutMs,
        ...(options.maxRoutes !== undefined ? { maxRoutes: options.maxRoutes } : {}),
        ...(options.storageState !== undefined ? { storageState: options.storageState } : {}),
        ...(options.headers !== undefined ? { headers: options.headers } : {}),
      });
    }

    const tasks: ReviewTask[] = [];
    for (const route of routes) {
      const routeBaseUrl = resolveRouteUrl(baseSite, route);
      const routeHeadUrl = resolveRouteUrl(headSite, route);
      // A page is only compared with itself on request. Otherwise the check could not fail.
      if (routeBaseUrl === routeHeadUrl && validatedBaseUrl !== validatedHeadUrl)
        throw new Error(
          `Base and head open the same page for the route "${route}". A route keeps only the host and the path of a target URL, so both targets need a different host, port or path.`,
        );
      for (const viewport of viewports) {
        tasks.push({ route, viewport, routeBaseUrl, routeHeadUrl });
      }
    }

    results = await mapWithConcurrency(tasks, concurrency, async (task) => {
      const rounds = oneSideAtATime ? undefined : captureRounds(2);
      const collectSide = (side: 'base' | 'head', url: string) =>
        collectPageSnapshot(browser, url, task.viewport, timeoutMs, {
          ...collectOptions,
          ...(collectOptions.steps ? { side, route: task.route } : {}),
          ...(rounds ? { rounds: rounds[side] } : {}),
        }).finally(rounds?.[side].leave);
      const base = collectSide('base', task.routeBaseUrl);
      if (oneSideAtATime) await base;
      const head = collectSide('head', task.routeHeadUrl);
      // Both sides end before an error is reported, and an error of the base side comes first.
      await Promise.allSettled([base, head]);
      const baseSnapshot = await base;
      const headSnapshot = await head;

      // A mask that exists on only one side still hides that area on both sides of the diff.
      const screenshots = compareScreenshots(baseSnapshot.screenshot, headSnapshot.screenshot, {
        ignoreRects: [...baseSnapshot.maskRects, ...headSnapshot.maskRects],
        visualThreshold,
        minRegionPixels: visualMinRegionPixels,
      });
      if (incomplete.has(task.route))
        headSnapshot.captureWarnings.push(
          'Crawl could not collect links on this route. Check the page and list child routes explicitly.',
        );
      for (const [snapshot, url] of [
        [baseSnapshot, task.routeBaseUrl],
        [headSnapshot, task.routeHeadUrl],
      ] as const) {
        const otherAddress = otherAddressWarning(savedState, url);
        if (otherAddress) snapshot.captureWarnings.unshift(otherAddress);
      }
      const captureWarnings = mergeCaptureWarnings(
        baseSnapshot.captureWarnings,
        headSnapshot.captureWarnings,
      );
      // An expired cookie explains a signed-out screen, so it comes before the other warnings.
      const expired = expiredCookieWarning(savedState, [task.routeBaseUrl, task.routeHeadUrl]);
      if (expired) captureWarnings.unshift(expired);
      const own = {
        base: addressRemover(baseSite, baseSnapshot.capturedUrl),
        head: addressRemover(headSite, headSnapshot.capturedUrl),
      };
      const { newLayoutIssues, existingLayoutIssues } = diffLayoutIssues(
        baseSnapshot.layoutIssues,
        headSnapshot.layoutIssues,
        own,
      );
      const { newConsoleIssues, existingConsoleIssues } = diffConsoleIssues(
        baseSnapshot.consoleIssues,
        headSnapshot.consoleIssues,
        own,
      );
      const networkDiff = diffNetworkRequests(
        baseSnapshot.networkRequests,
        headSnapshot.networkRequests,
        own,
      );

      return {
        route: task.route,
        viewport: task.viewport.name,
        baseUrl: baseSnapshot.url,
        headUrl: headSnapshot.url,
        screenshots,
        newLayoutIssues,
        existingLayoutIssues,
        newConsoleIssues,
        existingConsoleIssues,
        ...(captureWarnings.length > 0 ? { captureWarnings } : {}),
        ...(options.expectedStatus !== undefined
          ? {
              documentStatus: {
                expected: options.expectedStatus,
                base: baseSnapshot.documentStatus ?? null,
                head: headSnapshot.documentStatus ?? null,
              },
            }
          : {}),
        networkDiff,
      };
    });
  } finally {
    await browser.close();
  }

  const summary = computeSummary(results, visualThreshold);

  return {
    schemaVersion: '0.1',
    createdAt: new Date().toISOString(),
    baseUrl: splitUrlCredentials(validatedBaseUrl).url,
    headUrl: splitUrlCredentials(validatedHeadUrl).url,
    routes,
    viewports,
    colorScheme: options.colorScheme ?? DEFAULT_COLOR_SCHEME,
    visualThreshold,
    visualMinRegionPixels,
    summary,
    results,
  };
}

export type {
  BuiltInViewportName,
  ConsoleIssue,
  InspectCheckResult,
  InspectReport,
  InspectSummary,
  LayoutIssue,
  NetworkKeyChange,
  NetworkRequestSummary,
  NetworkStatusChange,
  ReviewReport,
  ReviewSummary,
  RouteDiffResult,
  ScreenshotComparison,
  ViewportName,
  ViewportPreset,
} from './types.js';

export {
  collectPageSnapshot,
  launchReviewBrowser,
  normalizeRoute,
  resolveRouteUrl,
  validateTargetUrl,
  type CollectPageOptions,
  type CollectedPageData,
} from './collect.js';
export { DEFAULT_CONCURRENCY, mapWithConcurrency } from './concurrency.js';
export {
  DEFAULT_MAX_ROUTES,
  discoverRoutes,
  extractSameOriginRoutes,
  normalizeCrawledPathname,
  normalizeMaxRoutes,
  type DiscoverRoutesOptions,
} from './crawl.js';
export {
  classifyConsoleSource,
  computeSummary,
  diffConsoleIssues,
  diffLayoutIssues,
  diffNetworkRequests,
  isCountedConsoleError,
  normalizeConsoleFingerprint,
} from './diff.js';
export { computeInspectSummary, runInspect, type RunInspectOptions } from './run-inspect.js';
export {
  DEFAULT_TIMEOUT_MS,
  DEFAULT_VISUAL_THRESHOLD,
  runReview,
  type RunReviewOptions,
} from './run-review.js';
export { DEFAULT_VIEWPORTS, VIEWPORT_PRESETS, parseViewportSpec } from './viewports.js';
export { compareScreenshots, padPng } from './visual-diff.js';

export const SCHEMA_VERSION = '0.1' as const;

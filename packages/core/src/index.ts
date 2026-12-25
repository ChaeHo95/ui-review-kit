export type {
  BuiltInViewportName,
  ColorChange,
  ConsoleIssue,
  DiffRegion,
  InspectCheckResult,
  InspectReport,
  InspectSummary,
  LayoutIssue,
  NetworkKeyChange,
  NetworkRequestSummary,
  NetworkStatusChange,
  PixelRect,
  ReviewReport,
  ReviewSummary,
  RouteDiffResult,
  ScreenshotComparison,
  VerticalShift,
  ViewportName,
  VisualChangeReason,
  ViewportPreset,
} from './types.js';

export { captureRounds } from './capture-rounds.js';
export {
  chromiumInstallCommand,
  collectPageSnapshot,
  hashRouteWarning,
  launchReviewBrowser,
  MissingChromiumError,
  normalizeRoute,
  resolveRouteUrl,
  validateTargetUrl,
  type CollectPageOptions,
  type CollectedPageData,
} from './collect.js';
export { DEFAULT_CONCURRENCY, mapWithConcurrency } from './concurrency.js';
export { quoteValue } from './quote-value.js';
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
  isVisualChange,
  normalizeConsoleFingerprint,
} from './diff.js';
export { computeInspectSummary, runInspect, type RunInspectOptions } from './run-inspect.js';
export {
  DEFAULT_TIMEOUT_MS,
  DEFAULT_VISUAL_MIN_REGION_PIXELS,
  DEFAULT_VISUAL_THRESHOLD,
  runReview,
  type RunReviewOptions,
} from './run-review.js';
export { DEFAULT_VIEWPORTS, VIEWPORT_PRESETS, parseViewportSpec } from './viewports.js';
export { DIFF_MASK_COLOR, DIFF_PADDING_ALPHA, DIFF_PADDING_COLOR } from './diff-mask.js';
export {
  MAX_DIFF_REGIONS,
  NO_PIXEL_DIFFERENCES,
  compareScreenshots,
  detectVerticalShift,
  findDiffRegions,
  padPng,
  type CompareScreenshotsOptions,
} from './visual-diff.js';

export const SCHEMA_VERSION = '0.1' as const;

export { inspectDesign, waitForAuditPage, type DesignObservation } from './page-audit.js';
export { closeContext, endWithin } from './time-limit.js';

export { ScenarioStepError } from './collect.js';
export type { ScenarioStep } from './collect.js';

export {
  assertStorageState,
  expiredCookieWarning,
  otherAddressWarning,
  readStorageState,
  StorageStateError,
  type ParsedStorageState,
  type StorageStateCookie,
  type StorageStateOrigin,
  type StorageStateProblem,
} from './storage-state.js';

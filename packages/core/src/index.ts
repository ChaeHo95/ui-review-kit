import type { ViewportName, ViewportPreset } from './types.js';

export type {
  ConsoleIssue,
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
  type CollectedPageData,
} from './collect.js';
export {
  classifyConsoleSource,
  computeSummary,
  diffConsoleIssues,
  diffLayoutIssues,
  diffNetworkRequests,
  isCountedConsoleError,
  normalizeConsoleFingerprint,
} from './diff.js';
export {
  DEFAULT_TIMEOUT_MS,
  DEFAULT_VISUAL_THRESHOLD,
  runReview,
  type RunReviewOptions,
} from './run-review.js';
export { compareScreenshots, padPng } from './visual-diff.js';

export const SCHEMA_VERSION = '0.1' as const;

export const VIEWPORT_PRESETS: Record<ViewportName, ViewportPreset> = {
  desktop: { name: 'desktop', width: 1440, height: 900 },
  mobile: { name: 'mobile', width: 375, height: 812 },
};

export const DEFAULT_VIEWPORTS: ViewportPreset[] = [
  VIEWPORT_PRESETS.desktop,
  VIEWPORT_PRESETS.mobile,
];

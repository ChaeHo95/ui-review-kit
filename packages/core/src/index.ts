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

export const SCHEMA_VERSION = '0.1' as const;

export const VIEWPORT_PRESETS: Record<ViewportName, ViewportPreset> = {
  desktop: { name: 'desktop', width: 1440, height: 900 },
  mobile: { name: 'mobile', width: 375, height: 812 },
};

export const DEFAULT_VIEWPORTS: ViewportPreset[] = [
  VIEWPORT_PRESETS.desktop,
  VIEWPORT_PRESETS.mobile,
];

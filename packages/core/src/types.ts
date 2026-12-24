export type BuiltInViewportName = 'desktop' | 'mobile';

export type ViewportName = BuiltInViewportName | (string & {});

export type ViewportPreset = {
  name: ViewportName;
  width: number;
  height: number;
};

export type LayoutIssue = {
  type: 'horizontal-overflow' | 'broken-image';
  selector: string;
  detail: string;
};

export type ConsoleIssue = {
  level: 'error' | 'warning';
  source: 'console' | 'pageerror' | 'hydration';
  message: string;
  fingerprint: string;
};

export type NetworkRequestSummary = {
  method: string;
  path: string;
  status: number;
  contentType?: string;
  responseKeys?: string[];
};

export type NetworkStatusChange = {
  method: string;
  path: string;
  baseStatus: number;
  headStatus: number;
  isRegression: boolean;
};

export type NetworkKeyChange = {
  method: string;
  path: string;
  addedKeys: string[];
  removedKeys: string[];
};

export type PixelRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type DiffRegion = PixelRect & {
  pixels: number;
};

export type VerticalShift = {
  fromY: number;
  deltaY: number;
  comparedRows: number;
  alignedDiffPixels: number;
  alignedDiffRatio: number;
};

export type VisualChangeReason = 'ratio' | 'region' | 'size';

/** One color of the base screenshot that became another color in head, as `#rrggbb`. */
export type ColorChange = { base: string; head: string; pixels: number };

export type ScreenshotComparison = {
  baseDataUrl: string;
  headDataUrl: string;
  diffDataUrl: string;
  width: number;
  height: number;
  diffPixels: number;
  diffRatio: number;
  baseWidth?: number;
  baseHeight?: number;
  headWidth?: number;
  headHeight?: number;
  overlapDiffPixels?: number;
  overlapDiffRatio?: number;
  paddingDiffPixels?: number;
  changed?: boolean;
  regions?: DiffRegion[];
  regionCount?: number;
  maxRegionPixels?: number;
  ignoredPixels?: number;
  verticalShift?: VerticalShift;
  /** Up to five recolored areas, largest first. Content that only moved is not listed. */
  colorChanges?: ColorChange[];
  /**
   * Why the check counts as a visual change: `ratio` (diffRatio is over the threshold), `region`
   * (one dense changed region reached the pixel limit) or `size` (the page size changed by at
   * least the pixel limit). Empty when `changed` is false.
   */
  changeReasons?: VisualChangeReason[];
  /** One plain sentence or two that say what differs, for people and for agents. */
  summary?: string;
};

export type RouteDiffResult = {
  route: string;
  viewport: ViewportName;
  baseUrl: string;
  headUrl: string;
  screenshots: ScreenshotComparison;
  newLayoutIssues: LayoutIssue[];
  existingLayoutIssues: LayoutIssue[];
  newConsoleIssues: ConsoleIssue[];
  existingConsoleIssues: ConsoleIssue[];
  captureWarnings?: string[];
  /** Present when the run set an expected status. `null` means the page had no HTTP response. */
  documentStatus?: { expected: number; base: number | null; head: number | null };
  networkDiff: {
    added: NetworkRequestSummary[];
    removed: NetworkRequestSummary[];
    statusChanged: NetworkStatusChange[];
    responseKeysChanged: NetworkKeyChange[];
  };
};

export type ReviewSummary = {
  totalChecks: number;
  visualChanges: number;
  newConsoleErrors: number;
  newLayoutIssues: number;
  networkRegressions: number;
  status: 'pass' | 'warn' | 'fail';
};

export type ReviewReport = {
  schemaVersion: '0.1';
  createdAt: string;
  baseUrl: string;
  headUrl: string;
  routes: string[];
  viewports: ViewportPreset[];
  /** The theme that each page was asked for. Reports of version 0.11.0 and earlier leave it out. */
  colorScheme?: 'light' | 'dark';
  visualThreshold?: number;
  visualMinRegionPixels?: number;
  summary: ReviewSummary;
  results: RouteDiffResult[];
};

export type InspectCheckResult = {
  route: string;
  viewport: ViewportName;
  url: string;
  screenshot: Uint8Array;
  layoutIssues: LayoutIssue[];
  consoleIssues: ConsoleIssue[];
  failedRequests: NetworkRequestSummary[];
  captureWarnings?: string[];
  status: 'pass' | 'fail';
};

export type InspectSummary = {
  totalChecks: number;
  layoutIssues: number;
  consoleErrors: number;
  networkErrors: number;
  status: 'pass' | 'fail';
};

export type InspectReport = {
  schemaVersion: '0.1';
  createdAt: string;
  url: string;
  routes: string[];
  viewports: ViewportPreset[];
  /** The theme that each page was asked for. */
  colorScheme?: 'light' | 'dark';
  summary: InspectSummary;
  results: InspectCheckResult[];
};

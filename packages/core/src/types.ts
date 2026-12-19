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
  summary: InspectSummary;
  results: InspectCheckResult[];
};

export type ViewportName = 'desktop' | 'mobile';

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

import type {
  ConsoleIssue,
  LayoutIssue,
  NetworkKeyChange,
  NetworkRequestSummary,
  NetworkStatusChange,
  ReviewSummary,
  RouteDiffResult,
} from './types.js';

const HYDRATION_PATTERN = /hydration|(?:text content|prop .+?) did not match|server-rendered html/i;

export function classifyConsoleSource(
  rawSource: 'console' | 'pageerror',
  message: string,
): ConsoleIssue['source'] {
  if (rawSource === 'pageerror') {
    return 'pageerror';
  }
  if (HYDRATION_PATTERN.test(message)) {
    return 'hydration';
  }
  return 'console';
}

export function normalizeConsoleFingerprint(
  source: ConsoleIssue['source'],
  message: string,
): string {
  const normalized = message
    .replace(/https?:\/\/[^/\s)'"]+/gi, '')
    .replace(/\?[^\s)'"]+/g, '')
    .replace(/:\d+:\d+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return `${source}:${normalized}`;
}

function layoutKey(issue: LayoutIssue): string {
  return JSON.stringify([
    issue.type,
    issue.selector,
    issue.type === 'broken-image' ? issue.detail : null,
  ]);
}

function strongestMessages(issues: ConsoleIssue[]) {
  const messages = new Map<string, ConsoleIssue>();
  for (const issue of issues) {
    if (!messages.has(issue.fingerprint) || issue.level === 'error')
      messages.set(issue.fingerprint, issue);
  }
  return messages;
}

export function diffLayoutIssues(
  baseIssues: LayoutIssue[],
  headIssues: LayoutIssue[],
): { newLayoutIssues: LayoutIssue[]; existingLayoutIssues: LayoutIssue[] } {
  const baseKeys = new Set(baseIssues.map(layoutKey));
  const seenHeadKeys = new Set<string>();
  const newLayoutIssues: LayoutIssue[] = [];
  const existingLayoutIssues: LayoutIssue[] = [];

  for (const issue of headIssues) {
    const key = layoutKey(issue);
    if (seenHeadKeys.has(key)) {
      continue;
    }
    seenHeadKeys.add(key);

    if (baseKeys.has(key)) {
      existingLayoutIssues.push(issue);
    } else {
      newLayoutIssues.push(issue);
    }
  }

  return { newLayoutIssues, existingLayoutIssues };
}

export function diffConsoleIssues(
  baseIssues: ConsoleIssue[],
  headIssues: ConsoleIssue[],
): { newConsoleIssues: ConsoleIssue[]; existingConsoleIssues: ConsoleIssue[] } {
  const baseMessages = strongestMessages(baseIssues);
  const newConsoleIssues: ConsoleIssue[] = [];
  const existingConsoleIssues: ConsoleIssue[] = [];

  for (const issue of strongestMessages(headIssues).values()) {
    const previous = baseMessages.get(issue.fingerprint);
    if (previous && (previous.level === 'error' || issue.level !== 'error')) {
      existingConsoleIssues.push(issue);
    } else {
      newConsoleIssues.push(issue);
    }
  }

  return { newConsoleIssues, existingConsoleIssues };
}

function aggregateRequests(requests: NetworkRequestSummary[]): Map<string, NetworkRequestSummary> {
  const map = new Map<string, NetworkRequestSummary>();

  for (const request of requests) {
    const method = request.method.toUpperCase();
    const key = `${method} ${request.path}`;
    const existing = map.get(key);

    if (!existing) {
      map.set(key, {
        method,
        path: request.path,
        status: request.status,
        ...(request.contentType !== undefined ? { contentType: request.contentType } : {}),
        ...(request.responseKeys !== undefined
          ? { responseKeys: [...new Set(request.responseKeys)].sort() }
          : {}),
      });
      continue;
    }

    const mergedStatus =
      request.status >= 400 && existing.status < 400
        ? request.status
        : existing.status >= 400 && request.status < 400
          ? existing.status
          : request.status;

    const mergedKeys =
      existing.responseKeys !== undefined || request.responseKeys !== undefined
        ? [...new Set([...(existing.responseKeys ?? []), ...(request.responseKeys ?? [])])].sort()
        : undefined;

    map.set(key, {
      method,
      path: request.path,
      status: mergedStatus,
      ...(request.contentType !== undefined
        ? { contentType: request.contentType }
        : existing.contentType !== undefined
          ? { contentType: existing.contentType }
          : {}),
      ...(mergedKeys !== undefined ? { responseKeys: mergedKeys } : {}),
    });
  }

  return map;
}

export function diffNetworkRequests(
  baseRequests: NetworkRequestSummary[],
  headRequests: NetworkRequestSummary[],
): RouteDiffResult['networkDiff'] {
  const baseMap = aggregateRequests(baseRequests);
  const headMap = aggregateRequests(headRequests);

  const added: NetworkRequestSummary[] = [];
  const removed: NetworkRequestSummary[] = [];
  const statusChanged: NetworkStatusChange[] = [];
  const responseKeysChanged: NetworkKeyChange[] = [];

  for (const [key, headReq] of headMap.entries()) {
    const baseReq = baseMap.get(key);
    if (!baseReq) {
      added.push(headReq);
      continue;
    }

    if (baseReq.status !== headReq.status) {
      statusChanged.push({
        method: headReq.method,
        path: headReq.path,
        baseStatus: baseReq.status,
        headStatus: headReq.status,
        isRegression: baseReq.status < 400 && headReq.status >= 400,
      });
    }

    if (baseReq.responseKeys !== undefined || headReq.responseKeys !== undefined) {
      const baseKeySet = new Set(baseReq.responseKeys ?? []);
      const headKeySet = new Set(headReq.responseKeys ?? []);
      const addedKeys = [...headKeySet].filter((item) => !baseKeySet.has(item)).sort();
      const removedKeys = [...baseKeySet].filter((item) => !headKeySet.has(item)).sort();

      if (addedKeys.length > 0 || removedKeys.length > 0) {
        responseKeysChanged.push({
          method: headReq.method,
          path: headReq.path,
          addedKeys,
          removedKeys,
        });
      }
    }
  }

  for (const [key, baseReq] of baseMap.entries()) {
    if (!headMap.has(key)) {
      removed.push(baseReq);
    }
  }

  return { added, removed, statusChanged, responseKeysChanged };
}

export function isCountedConsoleError(issue: ConsoleIssue): boolean {
  return issue.level === 'error' || issue.source === 'pageerror' || issue.source === 'hydration';
}

export function computeSummary(results: RouteDiffResult[], visualThreshold = 0.001): ReviewSummary {
  let visualChanges = 0;
  let newConsoleErrors = 0;
  let newLayoutIssues = 0;
  let networkRegressions = 0;
  let hasNetworkStructuralChanges = false;

  for (const result of results) {
    if (result.screenshots.diffRatio > visualThreshold) {
      visualChanges += 1;
    }

    newConsoleErrors += result.newConsoleIssues.filter(isCountedConsoleError).length;
    newLayoutIssues += result.newLayoutIssues.length;
    networkRegressions += result.networkDiff.statusChanged.filter(
      (change) => change.isRegression,
    ).length;

    if (
      result.networkDiff.added.length > 0 ||
      result.networkDiff.removed.length > 0 ||
      result.networkDiff.responseKeysChanged.length > 0
    ) {
      hasNetworkStructuralChanges = true;
    }
  }

  const status: ReviewSummary['status'] =
    newConsoleErrors > 0 || newLayoutIssues > 0 || networkRegressions > 0
      ? 'fail'
      : visualChanges > 0 || hasNetworkStructuralChanges
        ? 'warn'
        : 'pass';

  return {
    totalChecks: results.length,
    visualChanges,
    newConsoleErrors,
    newLayoutIssues,
    networkRegressions,
    status,
  };
}

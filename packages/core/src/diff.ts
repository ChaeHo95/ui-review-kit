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

/** A message as the page logged it. The comparison adds the fingerprint. */
export type ConsoleMessage = Omit<ConsoleIssue, 'fingerprint'>;

/** Removes the address of the side itself from a text. See `addressRemover`. */
type OwnAddress = { base: (text: string) => string; head: (text: string) => string };
const NO_ADDRESS: OwnAddress = { base: (text) => text, head: (text) => text };

const SERVER = /(?:https?|wss?):\/\/[^/\s)'"]+/gi;

export function normalizeConsoleFingerprint(
  source: ConsoleIssue['source'],
  message: string,
): string {
  const normalized = message
    .replace(/\?[^\s)'"]+/g, '')
    .replace(/:\d+:\d+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return `${source}:${normalized}`;
}

function layoutKey(issue: LayoutIssue, removeAddress: (text: string) => string): string {
  return JSON.stringify([
    issue.type,
    issue.selector,
    issue.type === 'broken-image' ? removeAddress(issue.detail) : null,
  ]);
}

function strongestMessages(issues: ConsoleMessage[], removeAddress: (text: string) => string) {
  const messages = new Map<string, ConsoleIssue>();
  for (const { level, source, message } of issues) {
    const fingerprint = normalizeConsoleFingerprint(source, removeAddress(message));
    if (!messages.has(fingerprint) || level === 'error')
      messages.set(fingerprint, { level, source, message, fingerprint });
  }
  return messages;
}

export function diffLayoutIssues(
  baseIssues: LayoutIssue[],
  headIssues: LayoutIssue[],
  own: OwnAddress = NO_ADDRESS,
): { newLayoutIssues: LayoutIssue[]; existingLayoutIssues: LayoutIssue[] } {
  const baseKeys = new Set(baseIssues.map((issue) => layoutKey(issue, own.base)));
  const seenHeadKeys = new Set<string>();
  const newLayoutIssues: LayoutIssue[] = [];
  const existingLayoutIssues: LayoutIssue[] = [];

  for (const issue of headIssues) {
    const key = layoutKey(issue, own.head);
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
  baseIssues: ConsoleMessage[],
  headIssues: ConsoleMessage[],
  own: OwnAddress = NO_ADDRESS,
): { newConsoleIssues: ConsoleIssue[]; existingConsoleIssues: ConsoleIssue[] } {
  const baseMessages = strongestMessages(baseIssues, own.base);
  const headMessages = strongestMessages(headIssues, own.head);
  const newConsoleIssues: ConsoleIssue[] = [];
  const existingConsoleIssues: ConsoleIssue[] = [];

  // Each side can have a service of its own, such as http://localhost:4000 and :4001. A message
  // about a server matches one about another server that only the other side has.
  const otherServers = new Map<string, ConsoleIssue[]>();
  for (const [fingerprint, issue] of baseMessages) {
    if (headMessages.has(fingerprint)) continue;
    const text = fingerprint.replace(SERVER, '');
    otherServers.set(text, [...(otherServers.get(text) ?? []), issue]);
  }

  for (const [fingerprint, issue] of headMessages) {
    const previous =
      baseMessages.get(fingerprint) ?? otherServers.get(fingerprint.replace(SERVER, ''))?.shift();
    if (previous && (previous.level === 'error' || issue.level !== 'error')) {
      existingConsoleIssues.push(issue);
    } else {
      newConsoleIssues.push(issue);
    }
  }

  return { newConsoleIssues, existingConsoleIssues };
}

function aggregateRequests(
  requests: NetworkRequestSummary[],
  removeAddress: (text: string) => string,
): Map<string, NetworkRequestSummary> {
  const map = new Map<string, NetworkRequestSummary>();

  for (const request of requests) {
    const method = request.method.toUpperCase();
    const key = `${method} ${removeAddress(request.path)}`;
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

    // A partial union can turn an unread body into a reported key removal.
    const mergedKeys =
      existing.responseKeys !== undefined && request.responseKeys !== undefined
        ? [...new Set([...existing.responseKeys, ...request.responseKeys])].sort()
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
  own: OwnAddress = NO_ADDRESS,
): RouteDiffResult['networkDiff'] {
  const baseMap = aggregateRequests(baseRequests, own.base);
  const headMap = aggregateRequests(headRequests, own.head);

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

    if (baseReq.responseKeys !== undefined && headReq.responseKeys !== undefined) {
      const baseKeySet = new Set(baseReq.responseKeys);
      const headKeySet = new Set(headReq.responseKeys);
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

const INNER_SCROLL_WARNING = /^Inner scroll container "(.+)" holds (\d+)px of content/;

/**
 * Merges capture warnings of both sides. A warning that only one side raised says which side,
 * because a container that scrolls only in head is itself a change worth knowing about. The same
 * container with a different content height on each side is one warning that names both heights.
 */
export function mergeCaptureWarnings(base: string[], head: string[]): string[] {
  const containerOf = (warning: string) => INNER_SCROLL_WARNING.exec(warning);
  const baseByContainer = new Map<string, string>();
  for (const warning of base) {
    const match = containerOf(warning);
    if (match?.[1] !== undefined) {
      baseByContainer.set(match[1], warning);
    }
  }
  const baseSet = new Set(base);
  const merged: string[] = [];
  const matchedBase = new Set<string>();
  for (const warning of new Set(head)) {
    if (baseSet.has(warning)) {
      matchedBase.add(warning);
      merged.push(warning);
      continue;
    }
    const match = containerOf(warning);
    const baseWarning = match?.[1] !== undefined ? baseByContainer.get(match[1]) : undefined;
    const baseHeight = baseWarning ? containerOf(baseWarning)?.[2] : undefined;
    if (baseWarning && baseHeight) {
      matchedBase.add(baseWarning);
      merged.push(`${warning} Base holds ${baseHeight}px in the same container.`);
      continue;
    }
    merged.push(`Head only: ${warning}`);
  }
  for (const warning of baseSet) {
    if (!matchedBase.has(warning)) {
      merged.push(`Base only: ${warning}`);
    }
  }
  return merged;
}

export function isCountedConsoleError(issue: ConsoleIssue): boolean {
  return issue.level === 'error' || issue.source === 'pageerror' || issue.source === 'hydration';
}

/**
 * Single source of truth for "this check changed visually". Reports written by older versions
 * lack the precomputed flag, so those fall back to the plain ratio rule.
 */
export function isVisualChange(
  screenshots: RouteDiffResult['screenshots'],
  visualThreshold = 0.001,
): boolean {
  return screenshots.changed ?? screenshots.diffRatio > visualThreshold;
}

export function computeSummary(results: RouteDiffResult[], visualThreshold = 0.001): ReviewSummary {
  let visualChanges = 0;
  let newConsoleErrors = 0;
  let newLayoutIssues = 0;
  let networkRegressions = 0;
  let hasNetworkStructuralChanges = false;

  for (const result of results) {
    if (isVisualChange(result.screenshots, visualThreshold)) {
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

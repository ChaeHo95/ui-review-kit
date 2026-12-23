import { readFileSync } from 'node:fs';

export type StorageStateProblem =
  | 'could not be read'
  | 'is empty'
  | 'is not valid JSON'
  | 'is not a saved browser state with "cookies" and "origins" lists';

/**
 * A saved sign-in state that cannot be used. `problem` holds the reason without the file path,
 * for output that must not name the file.
 */
export class StorageStateError extends Error {
  constructor(
    filePath: string,
    readonly problem: StorageStateProblem,
  ) {
    super(
      `Storage state file "${filePath}" ${problem}. Save the signed-in state again with Playwright's storageState() and pass that file.`,
    );
    this.name = 'StorageStateError';
  }
}

/** The cookie fields that decide where and how long a cookie applies. Names and values are dropped. */
export type StorageStateCookie = {
  domain?: string;
  path?: string;
  expires?: number;
  secure?: boolean;
};

export type ParsedStorageState = { cookies: StorageStateCookie[] };

const isList = (value: unknown): value is unknown[] | undefined =>
  value === undefined || Array.isArray(value);

/**
 * Reads a saved sign-in state once and keeps only what later checks need. No message built
 * from the result can hold a cookie name, a cookie value or a stored item.
 */
export function readStorageState(filePath: string): ParsedStorageState {
  let text: string;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch {
    throw new StorageStateError(filePath, 'could not be read');
  }
  let state: unknown;
  try {
    state = JSON.parse(text);
  } catch {
    throw new StorageStateError(filePath, text.trim() === '' ? 'is empty' : 'is not valid JSON');
  }
  if (typeof state !== 'object' || state === null || Array.isArray(state))
    throw new StorageStateError(
      filePath,
      'is not a saved browser state with "cookies" and "origins" lists',
    );
  const { cookies, origins } = state as { cookies?: unknown; origins?: unknown };
  if (!isList(cookies) || !isList(origins))
    throw new StorageStateError(
      filePath,
      'is not a saved browser state with "cookies" and "origins" lists',
    );
  return {
    cookies: (cookies ?? []).flatMap((item) => {
      if (typeof item !== 'object' || item === null) return [];
      const { domain, path, expires, secure } = item as Record<string, unknown>;
      return [
        {
          ...(typeof domain === 'string' ? { domain } : {}),
          ...(typeof path === 'string' ? { path } : {}),
          ...(typeof expires === 'number' ? { expires } : {}),
          ...(typeof secure === 'boolean' ? { secure } : {}),
        },
      ];
    }),
  };
}

/**
 * Checks a saved sign-in state before a browser starts, so a damaged file stops the run with a
 * message that names the file. The message never holds any part of the file's content.
 */
export function assertStorageState(filePath: string | undefined): void {
  if (filePath !== undefined) readStorageState(filePath);
}

function cookieApplies(cookie: StorageStateCookie, target: URL): boolean {
  if (cookie.domain === undefined) return false;
  // A cookie marked secure is never sent over plain HTTP, so it cannot explain a signed-out
  // page there (RFC 6265, section 5.4).
  if (cookie.secure === true && target.protocol !== 'https:') return false;
  const host = target.hostname.toLowerCase();
  const domain = cookie.domain.toLowerCase();
  const hostMatches = domain.startsWith('.')
    ? host === domain.slice(1) || host.endsWith(domain)
    : host === domain;
  if (!hostMatches) return false;
  const cookiePath = cookie.path;
  if (cookiePath === undefined || cookiePath === '' || cookiePath === '/') return true;
  const { pathname } = target;
  return (
    pathname === cookiePath ||
    pathname.startsWith(cookiePath.endsWith('/') ? cookiePath : cookiePath + '/')
  );
}

/**
 * A warning when the saved state holds cookies that expired and would have been sent to one of
 * the targets. Session cookies have no expiry and never count. The text holds a count only.
 */
export function expiredCookieWarning(
  state: ParsedStorageState | undefined,
  targetUrls: readonly string[],
  nowSeconds = Date.now() / 1000,
): string | undefined {
  if (!state) return undefined;
  const targets = targetUrls.flatMap((url) => (URL.canParse(url) ? [new URL(url)] : []));
  const expired = state.cookies.filter(
    (cookie) =>
      typeof cookie.expires === 'number' &&
      Number.isFinite(cookie.expires) &&
      cookie.expires > 0 &&
      cookie.expires <= nowSeconds &&
      targets.some((target) => cookieApplies(cookie, target)),
  ).length;
  if (expired === 0) return undefined;
  return `Storage state has ${expired === 1 ? '1 expired cookie' : `${expired} expired cookies`} for the target site. Sign in again and save the state with Playwright storageState() if the page appears signed out.`;
}

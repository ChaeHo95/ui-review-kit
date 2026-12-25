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

/** An address with stored items. The items are dropped. */
export type StorageStateOrigin = { origin: string; hasToken: boolean };

export type ParsedStorageState = {
  cookies: StorageStateCookie[];
  origins: StorageStateOrigin[];
};

/**
 * A JWT, or a name that ends in "token" with a text behind it. The quotes have backslashes where
 * an app stores JSON as text. A CSRF token does not count, because it belongs to a cookie sign-in.
 */
const SIGN_IN_TOKEN = /eyJ[\w-]+\.eyJ[\w-]+\.|(?<![cx]srf[-_]?)token\\*"\s*:\s*\\*"[^"\\]/i;

/** The names of this computer. A cookie and `localStorage` still belong to only one of them. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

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
    origins: (origins ?? []).flatMap((item) => {
      if (typeof item !== 'object' || item === null) return [];
      const { origin, localStorage } = item as Record<string, unknown>;
      if (typeof origin !== 'string' || !URL.canParse(origin)) return [];
      const hasToken =
        Array.isArray(localStorage) &&
        localStorage.some((entry: { name?: unknown; value?: unknown } | null) =>
          SIGN_IN_TOKEN.test(JSON.stringify({ [String(entry?.name)]: entry?.value })),
        );
      return [{ origin: new URL(origin).origin, hasToken }];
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

function cookieIsForHost(cookie: StorageStateCookie, target: URL): boolean {
  const domain = cookie.domain?.toLowerCase();
  const host = target.hostname.toLowerCase();
  if (domain === undefined) return false;
  return domain.startsWith('.')
    ? host === domain.slice(1) || host.endsWith(domain)
    : host === domain;
}

function cookieApplies(cookie: StorageStateCookie, target: URL): boolean {
  if (!cookieIsForHost(cookie, target)) return false;
  // Chromium sends a cookie marked secure over plain HTTP only to this computer. Elsewhere it
  // cannot explain a signed-out page.
  const isTrusted = target.protocol === 'https:' || LOOPBACK_HOSTS.has(target.hostname);
  if (cookie.secure === true && !isTrusted) return false;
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

/**
 * A warning when the saved sign-in cannot work at the address of the target. Both sides of a
 * comparison then show the same signed-out screen, and the check passes. The text holds no part
 * of the file.
 */
export function otherAddressWarning(
  state: ParsedStorageState | undefined,
  targetUrl: string,
): string | undefined {
  if (!state || !URL.canParse(targetUrl)) return undefined;
  const target = new URL(targetUrl);
  if (state.origins.some(({ origin }) => origin === target.origin)) return undefined;
  const isSameHost = ({ hostname }: URL) =>
    hostname === target.hostname ||
    (LOOPBACK_HOSTS.has(hostname) && LOOPBACK_HOSTS.has(target.hostname));
  if (state.origins.some(({ origin, hasToken }) => hasToken && isSameHost(new URL(origin))))
    return 'Storage state has a sign-in token in localStorage for another port or name of this host. localStorage belongs to one address, so the page can appear signed out. Check servers at the addresses where you signed in.';
  if (state.cookies.some((cookie) => cookieIsForHost(cookie, target))) return undefined;
  return 'Storage state has no cookie or localStorage for this address, so the page can appear signed out. Sign in at the host that the check opens and save the state again. localhost and 127.0.0.1 are different hosts.';
}

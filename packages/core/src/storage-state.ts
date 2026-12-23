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

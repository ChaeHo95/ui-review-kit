import { statSync } from 'node:fs';
import path from 'node:path';
import {
  normalizeRoute,
  parseViewportSpec,
  quoteValue,
  type ViewportPreset,
} from '@ui-review-kit/core';
import { addViewport, type FailOnMode, type InspectFailOnMode } from '../config.js';
import {
  FILE_PATH_RULE,
  flagName,
  HEADER_VALUE_RULE,
  isFileContent,
  isHeaderName,
  isHeaderValue,
} from '../input-rules.js';
import { CliUsageError } from './types.js';

export const VALID_FAIL_ON = new Set<FailOnMode>(['none', 'regressions', 'visual']);
export const VALID_INSPECT_FAIL_ON = new Set<InspectFailOnMode>(['none', 'regressions']);

const FLAG_HELP = 'Run with --help to see valid flags.';

/** An argument that the command does not know. Only a flag or a mistyped command is repeated. */
export function unknownArgument(argv: string[], index: number, command = ''): CliUsageError {
  const token = argv[index] ?? '';
  const isCommand = index === 0 && /^[a-z][a-z-]*$/i.test(token);
  const name = flagName(token) ?? (isCommand ? token : undefined);
  if (name) return new CliUsageError(`Unknown argument "${name}"${command}. ${FLAG_HELP}`);
  if (index === 0 && /^https?:\/\//i.test(token))
    return new CliUsageError(
      'A URL needs a command or a flag. Use "inspect <url>", or "--base <url>" with "--head <url>".',
    );
  const before = argv
    .slice(0, index)
    .map(flagName)
    .filter((flag) => flag !== undefined)
    .at(-1);
  return new CliUsageError(
    `Unexpected value${before ? ` after "${before}"` : ''}. Put quotes around a value that contains spaces. ${FLAG_HELP}`,
  );
}

/** Reads the path of a file. The content of the file in its place can hold a secret. */
export function parseFilePath(raw: string, flag: string): string {
  if (raw.trim().length === 0)
    throw new CliUsageError(`Flag "${flag}" requires a non-empty file path.`);
  if (isFileContent(raw)) throw new CliUsageError(`Flag "${flag}" ${FILE_PATH_RULE}`);
  return raw;
}

export function requireValue(
  argv: string[],
  index: number,
  flag: string,
): { value: string; nextIndex: number } {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new CliUsageError(`Flag "${flag}" requires a value.`);
  }
  return { value, nextIndex: index + 1 };
}

export function parsePath(raw: string, flag: string): string {
  try {
    return normalizeRoute(raw);
  } catch (error) {
    throw new CliUsageError(`Flag "${flag}": ${(error as Error).message}`, { cause: error });
  }
}

export function parseRoutes(raw: string): string[] {
  const parts = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  if (parts.length === 0) {
    throw new CliUsageError('Flag "--routes" must include at least one route.');
  }
  return [...new Set(parts.map((part) => parsePath(part, '--routes')))];
}

export function parseViewports(raw: string): ViewportPreset[] {
  const parts = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

  if (parts.length === 0) {
    throw new CliUsageError(
      'Flag "--viewports" must include at least one preset (desktop, mobile, WxH, or name:WxH).',
    );
  }

  const presets: ViewportPreset[] = [];

  for (const part of parts) {
    let preset: ViewportPreset;
    try {
      preset = parseViewportSpec(part);
    } catch (error) {
      throw new CliUsageError(error instanceof Error ? error.message : String(error), {
        cause: error,
      });
    }

    addViewport(presets, preset);
  }

  return presets;
}

export function parseFailOn(raw: string): FailOnMode {
  const normalized = raw.trim().toLowerCase();
  if (!VALID_FAIL_ON.has(normalized as FailOnMode)) {
    throw new CliUsageError(
      `Invalid --fail-on mode${quoteValue(raw)}. Allowed values are "none", "regressions", or "visual".`,
    );
  }
  return normalized as FailOnMode;
}

export function parseInspectFailOn(raw: string): InspectFailOnMode {
  const normalized = raw.trim().toLowerCase();
  if (!VALID_INSPECT_FAIL_ON.has(normalized as InspectFailOnMode)) {
    throw new CliUsageError(
      `Invalid --fail-on mode${quoteValue(raw)} for inspect. Allowed values are "none" or "regressions".`,
    );
  }
  return normalized as InspectFailOnMode;
}

export function parsePositiveInt(
  raw: string,
  flag: '--timeout' | '--concurrency' | '--max-routes' | '--ready-timeout',
): number {
  const trimmed = raw.trim();
  const unit = flag === '--timeout' || flag === '--ready-timeout' ? ' in ms' : '';
  if (!/^\d+$/.test(trimmed)) {
    throw new CliUsageError(
      `Invalid ${flag} value${quoteValue(raw)}. Provide a positive integer${unit}.`,
    );
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new CliUsageError(
      `Invalid ${flag} value${quoteValue(raw)}. Provide a positive integer${unit}.`,
    );
  }
  return parsed;
}

export function parseMaskSelectors(raw: string): string[] {
  const parts = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  if (parts.length === 0) {
    throw new CliUsageError('Flag "--mask" must include at least one CSS selector.');
  }
  return parts;
}

export function parseHeaderEntry(raw: string): { name: string; value: string } {
  if (/[\r\n]/.test(raw)) {
    throw new CliUsageError('Flag "--header" must not contain newline characters.');
  }
  const colonIndex = raw.indexOf(':');
  if (colonIndex <= 0) {
    throw new CliUsageError('Invalid --header format. Use "Name:Value".');
  }
  const name = raw.slice(0, colonIndex).trim();
  const value = raw.slice(colonIndex + 1).trim();
  if (!isHeaderName(name)) {
    throw new CliUsageError(
      'Flag "--header": The text before ":" is not a valid header name. Use "Name:Value".',
    );
  }
  if (!isHeaderValue(value)) {
    throw new CliUsageError(`Flag "--header": The value ${HEADER_VALUE_RULE}`);
  }
  return { name, value };
}

export function resolveCliStorageState(rawPath: string, cwd: string): string {
  const resolved = path.resolve(cwd, parseFilePath(rawPath, '--storage-state'));
  let stats;
  try {
    stats = statSync(resolved);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw new CliUsageError(`Storage state file not found: "${resolved}".`, { cause: error });
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new CliUsageError(`Failed to access storage state file "${resolved}": ${detail}`, {
      cause: error,
    });
  }

  if (!stats.isFile()) {
    throw new CliUsageError(`Storage state path is not a file: "${resolved}".`);
  }
  return resolved;
}

export function mergeHeaders(
  configHeaders?: Record<string, string>,
  cliHeaders?: Record<string, string>,
): Record<string, string> | undefined {
  if (!configHeaders && !cliHeaders) {
    return undefined;
  }
  return {
    ...(configHeaders ?? {}),
    ...(cliHeaders ?? {}),
  };
}

export function parseColorScheme(value: string): 'light' | 'dark' {
  if (value !== 'light' && value !== 'dark') {
    throw new CliUsageError('Flag "--color-scheme" must be "light" or "dark".');
  }
  return value;
}

/**
 * The config file lists the routes of the project. A page in the URLs of the command line is a
 * request for that page. Two paths are the folders of two previews, and the routes are in them.
 */
export function chooseRoutes(
  cliRoutes: string[] | undefined,
  configRoutes: string[] | undefined,
  typedUrls: string[],
): { routes?: string[]; notice?: string } {
  if (cliRoutes) return { routes: cliRoutes };
  if (!configRoutes) return {};
  const pages = new Set(
    typedUrls.map((typed) => {
      const { pathname, search, hash } = new URL(typed);
      return pathname + search + hash;
    }),
  );
  if (pages.size !== 1 || pages.has('/')) return { routes: configRoutes };
  return {
    notice:
      'The routes of the config file are not checked, because the URL names a page. Add --routes to check more pages.',
  };
}

import { statSync } from 'node:fs';
import path from 'node:path';
import { normalizeRoute, parseViewportSpec, type ViewportPreset } from '@ui-review-kit/core';
import { addViewport, type FailOnMode, type InspectFailOnMode } from '../config.js';
import { CliUsageError } from './types.js';

export const VALID_FAIL_ON = new Set<FailOnMode>(['none', 'regressions', 'visual']);
export const VALID_INSPECT_FAIL_ON = new Set<InspectFailOnMode>(['none', 'regressions']);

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
      `Invalid --fail-on mode "${raw}". Allowed values are "none", "regressions", or "visual".`,
    );
  }
  return normalized as FailOnMode;
}

export function parseInspectFailOn(raw: string): InspectFailOnMode {
  const normalized = raw.trim().toLowerCase();
  if (!VALID_INSPECT_FAIL_ON.has(normalized as InspectFailOnMode)) {
    throw new CliUsageError(
      `Invalid --fail-on mode "${raw}" for inspect. Allowed values are "none" or "regressions".`,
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
    throw new CliUsageError(`Invalid ${flag} value "${raw}". Provide a positive integer${unit}.`);
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new CliUsageError(`Invalid ${flag} value "${raw}". Provide a positive integer${unit}.`);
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
  if (name.length === 0) {
    throw new CliUsageError('Invalid --header format. Header name must not be empty.');
  }
  return { name, value };
}

export function resolveCliStorageState(rawPath: string, cwd: string): string {
  const resolved = path.resolve(cwd, rawPath);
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

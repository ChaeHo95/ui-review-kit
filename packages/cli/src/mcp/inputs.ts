import { statSync } from 'node:fs';
import path from 'node:path';
import { normalizeRoute, parseViewportSpec, type ViewportPreset } from '@ui-review-kit/core';
import { CliUsageError } from '../cli-args/types.js';
import { addViewport } from '../config.js';
import {
  FILE_PATH_RULE,
  HEADER_KEY_RULE,
  HEADER_VALUE_RULE,
  isFileContent,
  isHeaderName,
  isHeaderValue,
} from '../input-rules.js';

export function parseMcpPath(raw: string, field: string): string {
  try {
    return normalizeRoute(raw);
  } catch (error) {
    throw new CliUsageError(`"${field}": ${(error as Error).message}`, { cause: error });
  }
}

export function parseMcpRoutes(routes?: string[]): string[] | undefined {
  if (routes === undefined) {
    return undefined;
  }
  if (routes.length === 0) {
    throw new CliUsageError('"routes" must include at least one route.');
  }
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const item of routes) {
    if (item.trim().length === 0) {
      throw new CliUsageError('Each route must be a non-empty string.');
    }
    const route = parseMcpPath(item, 'routes');
    if (!seen.has(route)) {
      seen.add(route);
      normalized.push(route);
    }
  }
  return normalized;
}

export function parseMcpViewports(viewports?: string[]): ViewportPreset[] | undefined {
  if (viewports === undefined) {
    return undefined;
  }
  if (viewports.length === 0) {
    throw new CliUsageError('"viewports" must include at least one viewport.');
  }
  const presets: ViewportPreset[] = [];
  for (const raw of viewports) {
    let preset: ViewportPreset;
    try {
      preset = parseViewportSpec(raw);
    } catch (error) {
      throw new CliUsageError(error instanceof Error ? error.message : String(error), {
        cause: error,
      });
    }
    addViewport(presets, preset);
  }
  return presets;
}

export function validateMcpMask(mask?: string[]): string[] | undefined {
  if (mask === undefined) {
    return undefined;
  }
  const selectors: string[] = [];
  const seen = new Set<string>();
  for (const raw of mask) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      throw new CliUsageError('Each mask selector must be a non-empty string.');
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      selectors.push(trimmed);
    }
  }
  return selectors;
}

export function validateMcpStorageState(
  rawPath: string | undefined,
  cwd: string,
): string | undefined {
  if (rawPath === undefined) {
    return undefined;
  }
  if (rawPath.trim().length === 0) {
    throw new CliUsageError('"storageState" must be a non-empty file path.');
  }
  if (isFileContent(rawPath)) {
    throw new CliUsageError(`"storageState" ${FILE_PATH_RULE}`);
  }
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

export function validateMcpHeaders(
  raw?: Record<string, string>,
): Record<string, string> | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    const name = key.trim();
    if (!isHeaderName(name)) {
      throw new CliUsageError(`"headers" ${HEADER_KEY_RULE}`);
    }
    if (!isHeaderValue(value)) {
      throw new CliUsageError(`"headers.${name}" ${HEADER_VALUE_RULE}`);
    }
    headers[name] = value;
  }
  return headers;
}

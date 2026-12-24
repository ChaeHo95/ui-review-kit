import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  normalizeRoute,
  parseViewportSpec,
  validateTargetUrl,
  type ViewportPreset,
} from '@ui-review-kit/core';
import { jsonErrorPosition, parseJsonFile } from './agent-files.js';
import {
  FILE_PATH_RULE,
  HEADER_KEY_RULE,
  HEADER_VALUE_RULE,
  isFileContent,
  isHeaderName,
  isHeaderValue,
} from './input-rules.js';

export type FailOnMode = 'none' | 'regressions' | 'visual';
export type InspectFailOnMode = 'none' | 'regressions';

export const DEFAULT_CONFIG_FILENAME = 'ui-review-kit.config.json';

export const ALLOWED_CONFIG_KEYS: ReadonlySet<string> = new Set([
  '$schema',
  'base',
  'head',
  'baseRef',
  'serveCmd',
  'baseSetupCmd',
  'readyPath',
  'readyTimeout',
  'routes',
  'crawl',
  'scrollPage',
  'colorScheme',
  'maxRoutes',
  'viewports',
  'out',
  'markdownOut',
  'failOn',
  'timeout',
  'open',
  'mask',
  'storageState',
  'headers',
  'concurrency',
  'visualMinRegionPixels',
]);

const VALID_FAIL_ON = new Set<FailOnMode>(['none', 'regressions', 'visual']);

export type ReviewConfig = {
  base?: string;
  head?: string;
  baseRef?: string;
  serveCmd?: string;
  baseSetupCmd?: string;
  readyPath?: string;
  readyTimeout?: number;
  routes?: string[];
  crawl?: boolean;
  scrollPage?: boolean;
  colorScheme?: 'light' | 'dark';
  maxRoutes?: number;
  viewports?: ViewportPreset[];
  out?: string;
  markdownOut?: string;
  failOn?: FailOnMode;
  timeout?: number;
  open?: boolean;
  mask?: string[];
  storageState?: string;
  headers?: Record<string, string>;
  concurrency?: number;
  /** Size in pixels at which one dense changed region counts as a visual change. 0 turns it off. */
  visualMinRegionPixels?: number;
};

export type LoadedConfig = {
  filePath: string;
  config: ReviewConfig;
};

export class ConfigError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ConfigError';
  }
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function validateUrlField(value: unknown, field: 'base' | 'head', filePath: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ConfigError(
      `Invalid config file "${filePath}": "${field}" must be a non-empty http:// or https:// URL string.`,
    );
  }

  try {
    return validateTargetUrl(value, field);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`Invalid config file "${filePath}": ${detail}`, { cause: error });
  }
}

function validatePath(value: string, field: string, filePath: string): string {
  try {
    return normalizeRoute(value);
  } catch (error) {
    throw new ConfigError(
      `Invalid config file "${filePath}": "${field}": ${(error as Error).message}`,
      { cause: error },
    );
  }
}

function validateRoutesField(value: unknown, filePath: string): string[] {
  if (!Array.isArray(value)) {
    throw new ConfigError(
      `Invalid config file "${filePath}": "routes" must be a non-empty array of strings.`,
    );
  }

  if (value.length === 0) {
    throw new ConfigError(`Invalid config file "${filePath}": "routes" must not be empty.`);
  }

  const normalized: string[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < value.length; i += 1) {
    const item: unknown = value[i];
    if (typeof item !== 'string' || item.trim().length === 0) {
      throw new ConfigError(
        `Invalid config file "${filePath}": "routes[${i}]" must be a non-empty string.`,
      );
    }
    const route = validatePath(item, `routes[${i}]`, filePath);
    if (!seen.has(route)) {
      seen.add(route);
      normalized.push(route);
    }
  }

  return normalized;
}

function validateViewportsField(value: unknown, filePath: string): ViewportPreset[] {
  if (!Array.isArray(value)) {
    throw new ConfigError(
      `Invalid config file "${filePath}": "viewports" must be a non-empty array of viewport specs.`,
    );
  }

  if (value.length === 0) {
    throw new ConfigError(`Invalid config file "${filePath}": "viewports" must not be empty.`);
  }

  const presets: ViewportPreset[] = [];

  for (let i = 0; i < value.length; i += 1) {
    const item: unknown = value[i];
    if (typeof item !== 'string' || item.trim().length === 0) {
      throw new ConfigError(
        `Invalid config file "${filePath}": "viewports[${i}]" must be a non-empty viewport string.`,
      );
    }

    let preset: ViewportPreset;
    try {
      preset = parseViewportSpec(item);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new ConfigError(`Invalid config file "${filePath}": "viewports[${i}]": ${detail}`, {
        cause: error,
      });
    }

    addViewport(presets, preset);
  }

  return presets;
}

function validateNonEmptyStringField(
  value: unknown,
  field:
    'out' | 'markdownOut' | 'storageState' | 'baseRef' | 'serveCmd' | 'baseSetupCmd' | 'readyPath',
  filePath: string,
): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ConfigError(
      `Invalid config file "${filePath}": "${field}" must be a non-empty string.`,
    );
  }
  return value;
}

function validateColorSchemeField(value: unknown, filePath: string): 'light' | 'dark' {
  if (value !== 'light' && value !== 'dark') {
    throw new ConfigError(
      `Invalid config file "${filePath}": "colorScheme" must be "light" or "dark".`,
    );
  }
  return value;
}

function validateFailOnField(value: unknown, filePath: string): FailOnMode {
  if (typeof value !== 'string' || !VALID_FAIL_ON.has(value as FailOnMode)) {
    throw new ConfigError(
      `Invalid config file "${filePath}": "failOn" must be "none", "regressions", or "visual".`,
    );
  }
  return value as FailOnMode;
}

function validatePositiveIntField(
  value: unknown,
  field: 'timeout' | 'concurrency' | 'maxRoutes' | 'readyTimeout',
  filePath: string,
): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    const suffix = field === 'timeout' || field === 'readyTimeout' ? ' in milliseconds' : '';
    throw new ConfigError(
      `Invalid config file "${filePath}": "${field}" must be a positive integer${suffix}.`,
    );
  }
  return value;
}

function validateBooleanField(
  value: unknown,
  field: 'open' | 'crawl' | 'scrollPage',
  filePath: string,
): boolean {
  if (typeof value !== 'boolean') {
    throw new ConfigError(`Invalid config file "${filePath}": "${field}" must be a boolean.`);
  }
  return value;
}

function validateMaskField(value: unknown, filePath: string): string[] {
  if (!Array.isArray(value)) {
    throw new ConfigError(
      `Invalid config file "${filePath}": "mask" must be an array of non-empty CSS selector strings.`,
    );
  }

  const selectors: string[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < value.length; i += 1) {
    const item: unknown = value[i];
    if (typeof item !== 'string' || item.trim().length === 0) {
      throw new ConfigError(
        `Invalid config file "${filePath}": "mask[${i}]" must be a non-empty CSS selector string.`,
      );
    }
    const trimmed = item.trim();
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      selectors.push(trimmed);
    }
  }

  return selectors;
}

function validateHeadersField(value: unknown, filePath: string): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ConfigError(
      `Invalid config file "${filePath}": "headers" must be an object mapping header names to string values.`,
    );
  }

  const record = value as Record<string, unknown>;
  const headers: Record<string, string> = {};

  for (const [key, rawVal] of Object.entries(record)) {
    const name = key.trim();
    if (!isHeaderName(name)) {
      throw new ConfigError(`Invalid config file "${filePath}": "headers" ${HEADER_KEY_RULE}`);
    }
    if (typeof rawVal !== 'string') {
      throw new ConfigError(
        `Invalid config file "${filePath}": "headers.${name}" must be a string.`,
      );
    }
    if (!isHeaderValue(rawVal)) {
      throw new ConfigError(
        `Invalid config file "${filePath}": "headers.${name}" ${HEADER_VALUE_RULE}`,
      );
    }
    headers[name] = rawVal;
  }

  return headers;
}

function assertExistingFile(filePath: string, label: string): void {
  let stats;
  try {
    stats = statSync(filePath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw new ConfigError(`${label} file not found: "${filePath}".`, { cause: error });
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`Failed to access ${label} file "${filePath}": ${detail}`, {
      cause: error,
    });
  }

  if (!stats.isFile()) {
    throw new ConfigError(`${label} path is not a file: "${filePath}".`);
  }
}

export function validateConfigObject(raw: unknown, filePath: string): ReviewConfig {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ConfigError(`Invalid config file "${filePath}": root value must be a JSON object.`);
  }

  const record = raw as Record<string, unknown>;
  const unknownKeys = Object.keys(record).filter((key) => !ALLOWED_CONFIG_KEYS.has(key));
  if (unknownKeys.length > 0) {
    // A header at the top of the file is a key that holds its value.
    const names = unknownKeys.filter((key) => /^[$a-z][a-z_-]{0,39}$/i.test(key));
    const others = unknownKeys.length - names.length;
    if (others > 0)
      names.push(
        others === 1
          ? '1 key that is not an option name'
          : `${others} keys that are not option names`,
      );
    throw new ConfigError(
      `Invalid config file "${filePath}": unknown option(s): ${names.join(', ')}. Allowed options are: ${[...ALLOWED_CONFIG_KEYS].join(', ')}.`,
    );
  }

  const config: ReviewConfig = {};

  if (hasOwn(record, '$schema') && typeof record.$schema !== 'string') {
    throw new ConfigError(`Invalid config file "${filePath}": "$schema" must be a string.`);
  }
  if (hasOwn(record, 'base')) {
    config.base = validateUrlField(record.base, 'base', filePath);
  }
  if (hasOwn(record, 'head')) {
    config.head = validateUrlField(record.head, 'head', filePath);
  }
  if (hasOwn(record, 'baseRef')) {
    config.baseRef = validateNonEmptyStringField(record.baseRef, 'baseRef', filePath).trim();
  }
  if (hasOwn(record, 'serveCmd')) {
    config.serveCmd = validateNonEmptyStringField(record.serveCmd, 'serveCmd', filePath);
  }
  if (hasOwn(record, 'baseSetupCmd')) {
    config.baseSetupCmd = validateNonEmptyStringField(
      record.baseSetupCmd,
      'baseSetupCmd',
      filePath,
    );
  }
  if (hasOwn(record, 'readyPath')) {
    config.readyPath = validatePath(
      validateNonEmptyStringField(record.readyPath, 'readyPath', filePath),
      'readyPath',
      filePath,
    );
  }
  if (hasOwn(record, 'readyTimeout')) {
    config.readyTimeout = validatePositiveIntField(record.readyTimeout, 'readyTimeout', filePath);
  }
  if (config.baseRef !== undefined && (config.base !== undefined || config.head !== undefined)) {
    throw new ConfigError(
      `Invalid config file "${filePath}": "baseRef" cannot be used together with "base" or "head".`,
    );
  }
  if (hasOwn(record, 'routes')) {
    config.routes = validateRoutesField(record.routes, filePath);
  }
  if (hasOwn(record, 'crawl')) {
    config.crawl = validateBooleanField(record.crawl, 'crawl', filePath);
  }

  if (hasOwn(record, 'scrollPage')) {
    config.scrollPage = validateBooleanField(record.scrollPage, 'scrollPage', filePath);
  }
  if (hasOwn(record, 'colorScheme')) {
    config.colorScheme = validateColorSchemeField(record.colorScheme, filePath);
  }
  if (hasOwn(record, 'maxRoutes')) {
    config.maxRoutes = validatePositiveIntField(record.maxRoutes, 'maxRoutes', filePath);
  }
  if (hasOwn(record, 'viewports')) {
    config.viewports = validateViewportsField(record.viewports, filePath);
  }
  if (hasOwn(record, 'out')) {
    config.out = validateNonEmptyStringField(record.out, 'out', filePath);
  }
  if (hasOwn(record, 'markdownOut')) {
    config.markdownOut = validateNonEmptyStringField(record.markdownOut, 'markdownOut', filePath);
  }
  if (hasOwn(record, 'failOn')) {
    config.failOn = validateFailOnField(record.failOn, filePath);
  }
  if (hasOwn(record, 'timeout')) {
    config.timeout = validatePositiveIntField(record.timeout, 'timeout', filePath);
  }
  if (hasOwn(record, 'open')) {
    config.open = validateBooleanField(record.open, 'open', filePath);
  }
  if (hasOwn(record, 'mask')) {
    config.mask = validateMaskField(record.mask, filePath);
  }
  if (hasOwn(record, 'storageState')) {
    const rawStorageState = validateNonEmptyStringField(
      record.storageState,
      'storageState',
      filePath,
    );
    if (isFileContent(rawStorageState)) {
      throw new ConfigError(`Invalid config file "${filePath}": "storageState" ${FILE_PATH_RULE}`);
    }
    const resolvedStorageState = path.resolve(path.dirname(filePath), rawStorageState);
    assertExistingFile(resolvedStorageState, 'Storage state');
    config.storageState = resolvedStorageState;
  }
  if (hasOwn(record, 'headers')) {
    config.headers = validateHeadersField(record.headers, filePath);
  }
  if (hasOwn(record, 'concurrency')) {
    config.concurrency = validatePositiveIntField(record.concurrency, 'concurrency', filePath);
  }
  if (hasOwn(record, 'visualMinRegionPixels')) {
    const value = record.visualMinRegionPixels;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      throw new ConfigError(
        `Invalid config file "${filePath}": "visualMinRegionPixels" must be a non-negative integer.`,
      );
    }
    config.visualMinRegionPixels = value;
  }

  return config;
}

/** The parser message can quote the file, and a header value in it can be a secret. */
function invalidJson(filePath: string, error: unknown): ConfigError {
  return new ConfigError(
    `Invalid JSON in config file "${filePath}"${jsonErrorPosition(error)}. Check for text without quotes and for a missing or extra comma.`,
    { cause: error },
  );
}

export function loadConfigFile(filePath: string): LoadedConfig {
  assertExistingFile(filePath, 'Config');

  let rawText: string;
  try {
    rawText = readFileSync(filePath, 'utf8');
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`Failed to read config file "${filePath}": ${detail}`, { cause: error });
  }

  let parsed: unknown;
  try {
    parsed = parseJsonFile(rawText);
  } catch (error) {
    throw invalidJson(filePath, error);
  }

  return {
    filePath,
    config: validateConfigObject(parsed, filePath),
  };
}

/**
 * Reads only `colorScheme` from the default config file. `audit` and `scenario` ignore every
 * other key, so the rest of the file stays unchecked here.
 */
export function readConfigColorScheme(cwd: string): 'light' | 'dark' | undefined {
  const filePath = path.resolve(cwd, DEFAULT_CONFIG_FILENAME);
  if (!existsSync(filePath)) {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = parseJsonFile(readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw invalidJson(filePath, error);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ConfigError(`Invalid config file "${filePath}": root value must be a JSON object.`);
  }

  const record = parsed as Record<string, unknown>;
  return hasOwn(record, 'colorScheme')
    ? validateColorSchemeField(record.colorScheme, filePath)
    : undefined;
}

export function resolveConfig(options: {
  cwd: string;
  configPath?: string;
  noConfig: boolean;
}): LoadedConfig | undefined {
  if (options.noConfig) {
    return undefined;
  }

  if (options.configPath !== undefined) {
    const resolvedPath = path.resolve(options.cwd, options.configPath);
    return loadConfigFile(resolvedPath);
  }

  const defaultPath = path.resolve(options.cwd, DEFAULT_CONFIG_FILENAME);
  if (!existsSync(defaultPath)) {
    return undefined;
  }

  return loadConfigFile(defaultPath);
}

export function addViewport(presets: ViewportPreset[], preset: ViewportPreset) {
  const first = presets.find((item) => item.name === preset.name);
  if (!first) presets.push(preset);
  else if (first.width !== preset.width || first.height !== preset.height) {
    console.error(
      `Viewport "${preset.name}" already uses ${first.width}x${first.height}. Use a distinct name for ${preset.width}x${preset.height}.`,
    );
  }
}

import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  VIEWPORT_PRESETS,
  normalizeRoute,
  validateTargetUrl,
  type ViewportName,
  type ViewportPreset,
} from '@ui-review-kit/core';

export type FailOnMode = 'none' | 'regressions' | 'visual';

export const DEFAULT_CONFIG_FILENAME = 'ui-review-kit.config.json';

export const ALLOWED_CONFIG_KEYS: ReadonlySet<string> = new Set([
  '$schema',
  'base',
  'head',
  'routes',
  'viewports',
  'out',
  'markdownOut',
  'failOn',
  'timeout',
  'open',
]);

const VALID_FAIL_ON = new Set<FailOnMode>(['none', 'regressions', 'visual']);
const VALID_VIEWPORTS = new Set<ViewportName>(['desktop', 'mobile']);

export type ReviewConfig = {
  base?: string;
  head?: string;
  routes?: string[];
  viewports?: ViewportPreset[];
  out?: string;
  markdownOut?: string;
  failOn?: FailOnMode;
  timeout?: number;
  open?: boolean;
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
    const route = normalizeRoute(item);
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
      `Invalid config file "${filePath}": "viewports" must be a non-empty array of viewport names ("desktop" or "mobile").`,
    );
  }

  if (value.length === 0) {
    throw new ConfigError(`Invalid config file "${filePath}": "viewports" must not be empty.`);
  }

  const presets: ViewportPreset[] = [];
  const seen = new Set<ViewportName>();

  for (let i = 0; i < value.length; i += 1) {
    const item: unknown = value[i];
    if (typeof item !== 'string' || !VALID_VIEWPORTS.has(item as ViewportName)) {
      throw new ConfigError(
        `Invalid config file "${filePath}": "viewports[${i}]" must be "desktop" or "mobile".`,
      );
    }
    const name = item as ViewportName;
    if (!seen.has(name)) {
      seen.add(name);
      presets.push(VIEWPORT_PRESETS[name]);
    }
  }

  return presets;
}

function validateNonEmptyStringField(
  value: unknown,
  field: 'out' | 'markdownOut',
  filePath: string,
): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ConfigError(
      `Invalid config file "${filePath}": "${field}" must be a non-empty string.`,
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

function validateTimeoutField(value: unknown, filePath: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new ConfigError(
      `Invalid config file "${filePath}": "timeout" must be a positive integer in milliseconds.`,
    );
  }
  return value;
}

function validateOpenField(value: unknown, filePath: string): boolean {
  if (typeof value !== 'boolean') {
    throw new ConfigError(`Invalid config file "${filePath}": "open" must be a boolean.`);
  }
  return value;
}

export function validateConfigObject(raw: unknown, filePath: string): ReviewConfig {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ConfigError(`Invalid config file "${filePath}": root value must be a JSON object.`);
  }

  const record = raw as Record<string, unknown>;
  const unknownKeys = Object.keys(record).filter((key) => !ALLOWED_CONFIG_KEYS.has(key));
  if (unknownKeys.length > 0) {
    throw new ConfigError(
      `Invalid config file "${filePath}": unknown option(s): ${unknownKeys.join(', ')}. Allowed options are: $schema, base, head, routes, viewports, out, markdownOut, failOn, timeout, open.`,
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
  if (hasOwn(record, 'routes')) {
    config.routes = validateRoutesField(record.routes, filePath);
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
    config.timeout = validateTimeoutField(record.timeout, filePath);
  }
  if (hasOwn(record, 'open')) {
    config.open = validateOpenField(record.open, filePath);
  }

  return config;
}

export function loadConfigFile(filePath: string): LoadedConfig {
  let stats;
  try {
    stats = statSync(filePath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw new ConfigError(`Config file not found: "${filePath}".`, { cause: error });
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`Failed to access config file "${filePath}": ${detail}`, {
      cause: error,
    });
  }

  if (!stats.isFile()) {
    throw new ConfigError(`Config path is not a file: "${filePath}".`);
  }

  let rawText: string;
  try {
    rawText = readFileSync(filePath, 'utf8');
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`Failed to read config file "${filePath}": ${detail}`, { cause: error });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`Invalid JSON in config file "${filePath}": ${detail}`, { cause: error });
  }

  return {
    filePath,
    config: validateConfigObject(parsed, filePath),
  };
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

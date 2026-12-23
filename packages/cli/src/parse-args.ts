import { statSync } from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_CONCURRENCY,
  DEFAULT_TIMEOUT_MS,
  VIEWPORT_PRESETS,
  normalizeRoute,
  parseViewportSpec,
  validateTargetUrl,
  type ViewportPreset,
} from '@ui-review-kit/core';
import { addViewport, resolveConfig, type FailOnMode, type InspectFailOnMode } from './config.js';
import { DEFAULT_READY_PATH, DEFAULT_READY_TIMEOUT_MS } from './git-worktree.js';

export type { FailOnMode, InspectFailOnMode } from './config.js';

export type ParsedRunArgs = {
  kind: 'run';
  baseUrl: string;
  headUrl: string;
  routes: string[];
  crawl?: boolean;
  scrollPage?: boolean;
  colorScheme?: 'light' | 'dark';
  maxRoutes?: number;
  viewports: ViewportPreset[];
  outDir: string;
  markdownOut?: string;
  failOn: FailOnMode;
  open: boolean;
  timeoutMs: number;
  json: boolean;
  mask?: string[];
  storageState?: string;
  headers?: Record<string, string>;
  concurrency?: number;
  visualMinRegionPixels?: number;
};

export type ParsedGitRefArgs = {
  kind: 'git-ref';
  baseRef: string;
  serveCmd: string;
  baseSetupCmd?: string;
  readyPath: string;
  readyTimeoutMs: number;
  routes: string[];
  crawl?: boolean;
  scrollPage?: boolean;
  colorScheme?: 'light' | 'dark';
  maxRoutes?: number;
  viewports: ViewportPreset[];
  outDir: string;
  markdownOut?: string;
  failOn: FailOnMode;
  open: boolean;
  timeoutMs: number;
  json: boolean;
  mask?: string[];
  storageState?: string;
  headers?: Record<string, string>;
  concurrency?: number;
  visualMinRegionPixels?: number;
};

export type ParsedInspectArgs = {
  kind: 'inspect';
  url: string;
  routes: string[];
  crawl?: boolean;
  scrollPage?: boolean;
  colorScheme?: 'light' | 'dark';
  maxRoutes?: number;
  viewports: ViewportPreset[];
  outDir: string;
  failOn: InspectFailOnMode;
  timeoutMs: number;
  json: boolean;
  mask?: string[];
  storageState?: string;
  headers?: Record<string, string>;
  concurrency: number;
};

export type ParsedCliArgs =
  | { kind: 'help' }
  | { kind: 'version' }
  | { kind: 'mcp' }
  | ParsedRunArgs
  | ParsedGitRefArgs
  | ParsedInspectArgs;

export type ParseArgsEnv = {
  isCI?: boolean;
  isTTY?: boolean;
  cwd?: string;
};

export class CliUsageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CliUsageError';
  }
}

const VALID_FAIL_ON = new Set<FailOnMode>(['none', 'regressions', 'visual']);
const VALID_INSPECT_FAIL_ON = new Set<InspectFailOnMode>(['none', 'regressions']);

function requireValue(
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

function parseRoutes(raw: string): string[] {
  const parts = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  if (parts.length === 0) {
    throw new CliUsageError('Flag "--routes" must include at least one route.');
  }
  return [...new Set(parts.map(normalizeRoute))];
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

function parseFailOn(raw: string): FailOnMode {
  const normalized = raw.trim().toLowerCase();
  if (!VALID_FAIL_ON.has(normalized as FailOnMode)) {
    throw new CliUsageError(
      `Invalid --fail-on mode "${raw}". Allowed values are "none", "regressions", or "visual".`,
    );
  }
  return normalized as FailOnMode;
}

function parseInspectFailOn(raw: string): InspectFailOnMode {
  const normalized = raw.trim().toLowerCase();
  if (!VALID_INSPECT_FAIL_ON.has(normalized as InspectFailOnMode)) {
    throw new CliUsageError(
      `Invalid --fail-on mode "${raw}" for inspect. Allowed values are "none" or "regressions".`,
    );
  }
  return normalized as InspectFailOnMode;
}

function parsePositiveInt(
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

function parseMaskSelectors(raw: string): string[] {
  const parts = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  if (parts.length === 0) {
    throw new CliUsageError('Flag "--mask" must include at least one CSS selector.');
  }
  return parts;
}

function parseHeaderEntry(raw: string): { name: string; value: string } {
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

function resolveCliStorageState(rawPath: string, cwd: string): string {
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

function mergeHeaders(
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

function parseInspectArgs(argv: string[], cwd: string): ParsedCliArgs {
  let rawUrl: string | undefined;
  let cliRoutes: string[] | undefined;
  let cliCrawl: boolean | undefined;
  let cliScrollPage: boolean | undefined;
  let cliColorScheme: 'light' | 'dark' | undefined;
  let cliMaxRoutes: number | undefined;
  let cliViewports: ViewportPreset[] | undefined;
  let cliOutDir: string | undefined;
  let cliFailOn: InspectFailOnMode | undefined;
  let cliTimeoutMs: number | undefined;
  let cliMask: string[] | undefined;
  let cliStorageState: string | undefined;
  let cliHeaders: Record<string, string> | undefined;
  let cliConcurrency: number | undefined;
  let cliConfigPath: string | undefined;
  let noConfig = false;
  let json = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) {
      continue;
    }

    if (token === '--help' || token === '-h') {
      return { kind: 'help' };
    }
    if (token === '--version' || token === '-v') {
      return { kind: 'version' };
    }

    if (!token.startsWith('-')) {
      if (rawUrl !== undefined) {
        throw new CliUsageError(`Unexpected positional argument "${token}" for inspect.`);
      }
      rawUrl = token;
      continue;
    }

    const eqIndex = token.indexOf('=');
    const flag = eqIndex >= 0 ? token.slice(0, eqIndex) : token;
    const inlineValue = eqIndex >= 0 ? token.slice(eqIndex + 1) : undefined;

    const readValue = (): string => {
      if (inlineValue !== undefined) {
        if (inlineValue.length === 0) {
          throw new CliUsageError(`Flag "${flag}" requires a non-empty value.`);
        }
        return inlineValue;
      }
      const result = requireValue(argv, i, flag);
      i = result.nextIndex;
      return result.value;
    };

    switch (flag) {
      case '--url':
        rawUrl = readValue();
        break;
      case '--routes':
        cliRoutes = parseRoutes(readValue());
        break;
      case '--crawl':
        if (inlineValue !== undefined) {
          throw new CliUsageError('Flag "--crawl" does not accept a value.');
        }
        cliCrawl = true;
        break;
      case '--no-crawl':
        if (inlineValue !== undefined) {
          throw new CliUsageError('Flag "--no-crawl" does not accept a value.');
        }
        cliCrawl = false;
        break;
      case '--scroll-page':
        if (inlineValue !== undefined) {
          throw new CliUsageError('Flag "--scroll-page" does not accept a value.');
        }
        cliScrollPage = true;
        break;
      case '--no-scroll-page':
        if (inlineValue !== undefined) {
          throw new CliUsageError('Flag "--no-scroll-page" does not accept a value.');
        }
        cliScrollPage = false;
        break;
      case '--color-scheme':
        cliColorScheme = parseColorScheme(readValue());
        break;
      case '--max-routes':
        cliMaxRoutes = parsePositiveInt(readValue(), '--max-routes');
        break;
      case '--viewports':
        cliViewports = parseViewports(readValue());
        break;
      case '--out':
        cliOutDir = readValue();
        break;
      case '--fail-on':
        cliFailOn = parseInspectFailOn(readValue());
        break;
      case '--timeout':
        cliTimeoutMs = parsePositiveInt(readValue(), '--timeout');
        break;
      case '--mask': {
        const selectors = parseMaskSelectors(readValue());
        cliMask = [...new Set([...(cliMask ?? []), ...selectors])];
        break;
      }
      case '--storage-state': {
        const value = readValue();
        if (value.trim().length === 0) {
          throw new CliUsageError('Flag "--storage-state" requires a non-empty file path.');
        }
        cliStorageState = value;
        break;
      }
      case '--header': {
        const { name, value } = parseHeaderEntry(readValue());
        cliHeaders = { ...(cliHeaders ?? {}), [name]: value };
        break;
      }
      case '--concurrency':
        cliConcurrency = parsePositiveInt(readValue(), '--concurrency');
        break;
      case '--config':
      case '-c': {
        const value = readValue();
        if (value.trim().length === 0) {
          throw new CliUsageError(`Flag "${flag}" requires a non-empty file path.`);
        }
        cliConfigPath = value;
        break;
      }
      case '--no-config':
        if (inlineValue !== undefined) {
          throw new CliUsageError('Flag "--no-config" does not accept a value.');
        }
        noConfig = true;
        break;
      case '--json':
        if (inlineValue !== undefined) {
          throw new CliUsageError('Flag "--json" does not accept a value.');
        }
        json = true;
        break;
      default:
        throw new CliUsageError(
          `Unknown argument "${token}" for inspect. Run with --help to see valid flags.`,
        );
    }
  }

  if (cliConfigPath !== undefined && noConfig) {
    throw new CliUsageError('Flags "--config" and "--no-config" cannot be used together.');
  }

  const loadedConfig = resolveConfig({
    cwd,
    ...(cliConfigPath !== undefined ? { configPath: cliConfigPath } : {}),
    noConfig,
  });

  if (!rawUrl) {
    throw new CliUsageError(
      'Missing target URL for "inspect". Provide "ui-review-kit inspect <url>" or "--url <url>".',
    );
  }

  let validatedUrl: string;
  try {
    validatedUrl = validateTargetUrl(rawUrl, 'target');
  } catch (error) {
    throw new CliUsageError(error instanceof Error ? error.message : String(error), {
      cause: error,
    });
  }

  const storageState =
    cliStorageState !== undefined
      ? resolveCliStorageState(cliStorageState, cwd)
      : loadedConfig?.config.storageState;

  const outDir =
    cliOutDir !== undefined
      ? cliOutDir
      : loadedConfig?.config.out !== undefined
        ? path.resolve(path.dirname(loadedConfig.filePath), loadedConfig.config.out)
        : '.ui-review-kit';

  const configInspectFailOn: InspectFailOnMode | undefined =
    loadedConfig?.config.failOn === 'none' || loadedConfig?.config.failOn === 'regressions'
      ? loadedConfig.config.failOn
      : undefined;

  const mask = cliMask ?? loadedConfig?.config.mask;
  const headers = mergeHeaders(loadedConfig?.config.headers, cliHeaders);
  const crawl = cliCrawl ?? loadedConfig?.config.crawl;
  const scrollPage = cliScrollPage ?? loadedConfig?.config.scrollPage;
  const colorScheme = cliColorScheme ?? loadedConfig?.config.colorScheme;
  const maxRoutes = cliMaxRoutes ?? loadedConfig?.config.maxRoutes;

  return {
    kind: 'inspect',
    url: validatedUrl,
    routes: cliRoutes ?? loadedConfig?.config.routes ?? ['/'],
    ...(crawl ? { crawl: true } : {}),
    ...(scrollPage ? { scrollPage: true } : {}),
    ...(colorScheme ? { colorScheme } : {}),
    ...(maxRoutes !== undefined ? { maxRoutes } : {}),
    viewports: cliViewports ??
      loadedConfig?.config.viewports ?? [VIEWPORT_PRESETS.desktop, VIEWPORT_PRESETS.mobile],
    outDir,
    failOn: cliFailOn ?? configInspectFailOn ?? 'regressions',
    timeoutMs: cliTimeoutMs ?? loadedConfig?.config.timeout ?? DEFAULT_TIMEOUT_MS,
    json,
    ...(mask !== undefined ? { mask } : {}),
    ...(storageState !== undefined ? { storageState } : {}),
    ...(headers !== undefined ? { headers } : {}),
    concurrency: cliConcurrency ?? loadedConfig?.config.concurrency ?? DEFAULT_CONCURRENCY,
  };
}

export function parseCliArgs(argv: string[], env: ParseArgsEnv = {}): ParsedCliArgs {
  const isCI = env.isCI ?? process.env.CI === 'true';
  const isTTY = env.isTTY ?? Boolean(process.stdout.isTTY);
  const cwd = env.cwd ?? process.cwd();

  if (argv[0] === 'inspect') {
    return parseInspectArgs(argv.slice(1), cwd);
  }

  if (argv[0] === 'mcp') {
    for (const token of argv.slice(1)) {
      if (token === '--help' || token === '-h') {
        return { kind: 'help' };
      }
      if (token === '--version' || token === '-v') {
        return { kind: 'version' };
      }
      throw new CliUsageError(
        `Unknown argument "${token}" for mcp. Run "ui-review-kit mcp" with no extra flags.`,
      );
    }
    return { kind: 'mcp' };
  }

  let rawBase: string | undefined;
  let rawHead: string | undefined;
  let cliBaseRef: string | undefined;
  let cliServeCmd: string | undefined;
  let cliBaseSetupCmd: string | undefined;
  let cliReadyPath: string | undefined;
  let cliReadyTimeoutMs: number | undefined;
  let cliRoutes: string[] | undefined;
  let cliCrawl: boolean | undefined;
  let cliScrollPage: boolean | undefined;
  let cliColorScheme: 'light' | 'dark' | undefined;
  let cliMaxRoutes: number | undefined;
  let cliViewports: ViewportPreset[] | undefined;
  let cliOutDir: string | undefined;
  let cliMarkdownOut: string | undefined;
  let cliFailOn: FailOnMode | undefined;
  let cliOpen: boolean | undefined;
  let cliTimeoutMs: number | undefined;
  let cliMask: string[] | undefined;
  let cliStorageState: string | undefined;
  let cliHeaders: Record<string, string> | undefined;
  let cliConcurrency: number | undefined;
  let cliVisualMinRegionPixels: number | undefined;
  let cliConfigPath: string | undefined;
  let noConfig = false;
  let json = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) {
      continue;
    }

    if (token === '--help' || token === '-h') {
      return { kind: 'help' };
    }
    if (token === '--version' || token === '-v') {
      return { kind: 'version' };
    }

    const eqIndex = token.indexOf('=');
    const flag = eqIndex >= 0 ? token.slice(0, eqIndex) : token;
    const inlineValue = eqIndex >= 0 ? token.slice(eqIndex + 1) : undefined;

    const readValue = (): string => {
      if (inlineValue !== undefined) {
        if (inlineValue.length === 0) {
          throw new CliUsageError(`Flag "${flag}" requires a non-empty value.`);
        }
        return inlineValue;
      }
      const result = requireValue(argv, i, flag);
      i = result.nextIndex;
      return result.value;
    };

    switch (flag) {
      case '--base':
        rawBase = readValue();
        break;
      case '--head':
        rawHead = readValue();
        break;
      case '--base-ref': {
        const value = readValue().trim();
        if (value.length === 0) {
          throw new CliUsageError('Flag "--base-ref" requires a non-empty git ref.');
        }
        cliBaseRef = value;
        break;
      }
      case '--serve-cmd': {
        const value = readValue();
        if (value.trim().length === 0) {
          throw new CliUsageError('Flag "--serve-cmd" requires a non-empty command.');
        }
        cliServeCmd = value;
        break;
      }
      case '--base-setup-cmd': {
        const value = readValue();
        if (value.trim().length === 0) {
          throw new CliUsageError('Flag "--base-setup-cmd" requires a non-empty command.');
        }
        cliBaseSetupCmd = value;
        break;
      }
      case '--ready-path': {
        const value = readValue();
        if (value.trim().length === 0) {
          throw new CliUsageError('Flag "--ready-path" requires a non-empty HTTP path.');
        }
        cliReadyPath = normalizeRoute(value);
        break;
      }
      case '--ready-timeout':
        cliReadyTimeoutMs = parsePositiveInt(readValue(), '--ready-timeout');
        break;
      case '--routes':
        cliRoutes = parseRoutes(readValue());
        break;
      case '--crawl':
        if (inlineValue !== undefined) {
          throw new CliUsageError('Flag "--crawl" does not accept a value.');
        }
        cliCrawl = true;
        break;
      case '--no-crawl':
        if (inlineValue !== undefined) {
          throw new CliUsageError('Flag "--no-crawl" does not accept a value.');
        }
        cliCrawl = false;
        break;
      case '--scroll-page':
        if (inlineValue !== undefined) {
          throw new CliUsageError('Flag "--scroll-page" does not accept a value.');
        }
        cliScrollPage = true;
        break;
      case '--no-scroll-page':
        if (inlineValue !== undefined) {
          throw new CliUsageError('Flag "--no-scroll-page" does not accept a value.');
        }
        cliScrollPage = false;
        break;
      case '--color-scheme':
        cliColorScheme = parseColorScheme(readValue());
        break;
      case '--max-routes':
        cliMaxRoutes = parsePositiveInt(readValue(), '--max-routes');
        break;
      case '--viewports':
        cliViewports = parseViewports(readValue());
        break;
      case '--out':
        cliOutDir = readValue();
        break;
      case '--markdown-out': {
        const value = readValue();
        if (value.trim().length === 0) {
          throw new CliUsageError('Flag "--markdown-out" requires a non-empty file path.');
        }
        cliMarkdownOut = value;
        break;
      }
      case '--fail-on':
        cliFailOn = parseFailOn(readValue());
        break;
      case '--timeout':
        cliTimeoutMs = parsePositiveInt(readValue(), '--timeout');
        break;
      case '--mask': {
        const selectors = parseMaskSelectors(readValue());
        cliMask = [...new Set([...(cliMask ?? []), ...selectors])];
        break;
      }
      case '--storage-state': {
        const value = readValue();
        if (value.trim().length === 0) {
          throw new CliUsageError('Flag "--storage-state" requires a non-empty file path.');
        }
        cliStorageState = value;
        break;
      }
      case '--header': {
        const { name, value } = parseHeaderEntry(readValue());
        cliHeaders = { ...(cliHeaders ?? {}), [name]: value };
        break;
      }
      case '--concurrency':
        cliConcurrency = parsePositiveInt(readValue(), '--concurrency');
        break;
      case '--visual-min-region-pixels': {
        const raw = readValue();
        if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(Number.parseInt(raw.trim(), 10))) {
          throw new CliUsageError(
            `Invalid --visual-min-region-pixels value "${raw}". Provide a non-negative integer.`,
          );
        }
        cliVisualMinRegionPixels = Number.parseInt(raw.trim(), 10);
        break;
      }
      case '--config':
      case '-c': {
        const value = readValue();
        if (value.trim().length === 0) {
          throw new CliUsageError(`Flag "${flag}" requires a non-empty file path.`);
        }
        cliConfigPath = value;
        break;
      }
      case '--no-config':
        if (inlineValue !== undefined) {
          throw new CliUsageError('Flag "--no-config" does not accept a value.');
        }
        noConfig = true;
        break;
      case '--open':
        if (inlineValue !== undefined) {
          throw new CliUsageError('Flag "--open" does not accept a value.');
        }
        cliOpen = true;
        break;
      case '--no-open':
        if (inlineValue !== undefined) {
          throw new CliUsageError('Flag "--no-open" does not accept a value.');
        }
        cliOpen = false;
        break;
      case '--json':
        if (inlineValue !== undefined) {
          throw new CliUsageError('Flag "--json" does not accept a value.');
        }
        json = true;
        break;
      default:
        throw new CliUsageError(`Unknown argument "${token}". Run with --help to see valid flags.`);
    }
  }

  if (cliConfigPath !== undefined && noConfig) {
    throw new CliUsageError('Flags "--config" and "--no-config" cannot be used together.');
  }

  if (cliBaseRef !== undefined && (rawBase !== undefined || rawHead !== undefined)) {
    throw new CliUsageError('Flag "--base-ref" cannot be used together with "--base" or "--head".');
  }

  const loadedConfig = resolveConfig({
    cwd,
    ...(cliConfigPath !== undefined ? { configPath: cliConfigPath } : {}),
    noConfig,
  });

  const storageState =
    cliStorageState !== undefined
      ? resolveCliStorageState(cliStorageState, cwd)
      : loadedConfig?.config.storageState;

  const outDir =
    cliOutDir !== undefined
      ? cliOutDir
      : loadedConfig?.config.out !== undefined
        ? path.resolve(path.dirname(loadedConfig.filePath), loadedConfig.config.out)
        : '.ui-review-kit';

  const markdownOut =
    cliMarkdownOut !== undefined
      ? cliMarkdownOut
      : loadedConfig?.config.markdownOut !== undefined
        ? path.resolve(path.dirname(loadedConfig.filePath), loadedConfig.config.markdownOut)
        : undefined;

  const mask = cliMask ?? loadedConfig?.config.mask;
  const headers = mergeHeaders(loadedConfig?.config.headers, cliHeaders);
  const concurrency = cliConcurrency ?? loadedConfig?.config.concurrency;
  const visualMinRegionPixels =
    cliVisualMinRegionPixels ?? loadedConfig?.config.visualMinRegionPixels;
  const crawl = cliCrawl ?? loadedConfig?.config.crawl;
  const scrollPage = cliScrollPage ?? loadedConfig?.config.scrollPage;
  const colorScheme = cliColorScheme ?? loadedConfig?.config.colorScheme;
  const maxRoutes = cliMaxRoutes ?? loadedConfig?.config.maxRoutes;

  const useGitRefMode =
    cliBaseRef !== undefined ||
    (rawBase === undefined && rawHead === undefined && loadedConfig?.config.baseRef !== undefined);

  if (useGitRefMode) {
    const baseRef = cliBaseRef ?? loadedConfig?.config.baseRef;
    const serveCmd = cliServeCmd ?? loadedConfig?.config.serveCmd;
    if (!baseRef) {
      throw new CliUsageError('Missing required flag "--base-ref <ref>".');
    }
    if (!serveCmd) {
      throw new CliUsageError('Missing required flag "--serve-cmd <cmd>" when using "--base-ref".');
    }
    const baseSetupCmd = cliBaseSetupCmd ?? loadedConfig?.config.baseSetupCmd;
    const readyPath = cliReadyPath ?? loadedConfig?.config.readyPath ?? DEFAULT_READY_PATH;
    const readyTimeoutMs =
      cliReadyTimeoutMs ?? loadedConfig?.config.readyTimeout ?? DEFAULT_READY_TIMEOUT_MS;

    return {
      kind: 'git-ref',
      baseRef,
      serveCmd,
      ...(baseSetupCmd !== undefined ? { baseSetupCmd } : {}),
      readyPath,
      readyTimeoutMs,
      routes: cliRoutes ?? loadedConfig?.config.routes ?? ['/'],
      ...(crawl ? { crawl: true } : {}),
      ...(scrollPage ? { scrollPage: true } : {}),
      ...(colorScheme ? { colorScheme } : {}),
      ...(maxRoutes !== undefined ? { maxRoutes } : {}),
      viewports: cliViewports ??
        loadedConfig?.config.viewports ?? [VIEWPORT_PRESETS.desktop, VIEWPORT_PRESETS.mobile],
      outDir,
      ...(markdownOut !== undefined ? { markdownOut } : {}),
      failOn: cliFailOn ?? loadedConfig?.config.failOn ?? 'regressions',
      open: cliOpen ?? loadedConfig?.config.open ?? (!isCI && isTTY),
      timeoutMs: cliTimeoutMs ?? loadedConfig?.config.timeout ?? DEFAULT_TIMEOUT_MS,
      json,
      ...(mask !== undefined ? { mask } : {}),
      ...(storageState !== undefined ? { storageState } : {}),
      ...(headers !== undefined ? { headers } : {}),
      ...(concurrency !== undefined ? { concurrency } : {}),
      ...(visualMinRegionPixels !== undefined ? { visualMinRegionPixels } : {}),
    };
  }

  let cliBaseUrl: string | undefined;
  let cliHeadUrl: string | undefined;
  try {
    if (rawBase !== undefined) {
      cliBaseUrl = validateTargetUrl(rawBase, 'base');
    }
    if (rawHead !== undefined) {
      cliHeadUrl = validateTargetUrl(rawHead, 'head');
    }
  } catch (error) {
    throw new CliUsageError(error instanceof Error ? error.message : String(error), {
      cause: error,
    });
  }

  const baseUrl = cliBaseUrl ?? loadedConfig?.config.base;
  const headUrl = cliHeadUrl ?? loadedConfig?.config.head;

  if (!baseUrl) {
    throw new CliUsageError('Missing required flag "--base <url>".');
  }
  if (!headUrl) {
    throw new CliUsageError('Missing required flag "--head <url>".');
  }

  return {
    kind: 'run',
    baseUrl,
    headUrl,
    routes: cliRoutes ?? loadedConfig?.config.routes ?? ['/'],
    ...(crawl ? { crawl: true } : {}),
    ...(scrollPage ? { scrollPage: true } : {}),
    ...(colorScheme ? { colorScheme } : {}),
    ...(maxRoutes !== undefined ? { maxRoutes } : {}),
    viewports: cliViewports ??
      loadedConfig?.config.viewports ?? [VIEWPORT_PRESETS.desktop, VIEWPORT_PRESETS.mobile],
    outDir,
    ...(markdownOut !== undefined ? { markdownOut } : {}),
    failOn: cliFailOn ?? loadedConfig?.config.failOn ?? 'regressions',
    open: cliOpen ?? loadedConfig?.config.open ?? (!isCI && isTTY),
    timeoutMs: cliTimeoutMs ?? loadedConfig?.config.timeout ?? DEFAULT_TIMEOUT_MS,
    json,
    ...(mask !== undefined ? { mask } : {}),
    ...(storageState !== undefined ? { storageState } : {}),
    ...(headers !== undefined ? { headers } : {}),
    ...(concurrency !== undefined ? { concurrency } : {}),
    ...(visualMinRegionPixels !== undefined ? { visualMinRegionPixels } : {}),
  };
}

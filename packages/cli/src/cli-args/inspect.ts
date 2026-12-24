import path from 'node:path';
import {
  DEFAULT_CONCURRENCY,
  DEFAULT_TIMEOUT_MS,
  VIEWPORT_PRESETS,
  validateTargetUrl,
  type ViewportPreset,
} from '@ui-review-kit/core';
import { resolveConfig, type InspectFailOnMode } from '../config.js';
import { CliUsageError, type ParsedCliArgs } from './types.js';
import {
  mergeHeaders,
  parseColorScheme,
  parseHeaderEntry,
  parseInspectFailOn,
  parseMaskSelectors,
  parsePositiveInt,
  parseRoutes,
  parseViewports,
  requireValue,
  resolveCliStorageState,
} from './validators.js';

export function parseInspectArgs(argv: string[], cwd: string): ParsedCliArgs {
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

  // The config file lists the routes of the project. A page in the URL is a request for that page.
  const { pathname, search, hash } = new URL(validatedUrl);
  const routes =
    cliRoutes ?? (pathname + search + hash === '/' ? loadedConfig?.config.routes : undefined);

  return {
    kind: 'inspect',
    url: validatedUrl,
    ...(routes !== undefined ? { routes } : {}),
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

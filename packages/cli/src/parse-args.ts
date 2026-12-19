import path from 'node:path';
import {
  DEFAULT_TIMEOUT_MS,
  VIEWPORT_PRESETS,
  normalizeRoute,
  validateTargetUrl,
  type ViewportName,
  type ViewportPreset,
} from '@ui-review-kit/core';
import { resolveConfig, type FailOnMode } from './config.js';

export type { FailOnMode } from './config.js';

export type ParsedRunArgs = {
  kind: 'run';
  baseUrl: string;
  headUrl: string;
  routes: string[];
  viewports: ViewportPreset[];
  outDir: string;
  markdownOut?: string;
  failOn: FailOnMode;
  open: boolean;
  timeoutMs: number;
  json: boolean;
};

export type ParsedCliArgs = { kind: 'help' } | { kind: 'version' } | ParsedRunArgs;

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
const VALID_VIEWPORTS = new Set<ViewportName>(['desktop', 'mobile']);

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

function parseViewports(raw: string): ViewportPreset[] {
  const parts = raw
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0);

  if (parts.length === 0) {
    throw new CliUsageError(
      'Flag "--viewports" must include at least one preset (desktop, mobile).',
    );
  }

  const presets: ViewportPreset[] = [];
  const seen = new Set<ViewportName>();

  for (const part of parts) {
    if (!VALID_VIEWPORTS.has(part as ViewportName)) {
      throw new CliUsageError(
        `Invalid viewport "${part}". Allowed values are "desktop" and "mobile".`,
      );
    }
    const name = part as ViewportName;
    if (!seen.has(name)) {
      seen.add(name);
      presets.push(VIEWPORT_PRESETS[name]);
    }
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

function parseTimeout(raw: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new CliUsageError(`Invalid --timeout value "${raw}". Provide a positive integer in ms.`);
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new CliUsageError(`Invalid --timeout value "${raw}". Provide a positive integer in ms.`);
  }
  return parsed;
}

export function parseCliArgs(argv: string[], env: ParseArgsEnv = {}): ParsedCliArgs {
  const isCI = env.isCI ?? process.env.CI === 'true';
  const isTTY = env.isTTY ?? Boolean(process.stdout.isTTY);
  const cwd = env.cwd ?? process.cwd();

  let rawBase: string | undefined;
  let rawHead: string | undefined;
  let cliRoutes: string[] | undefined;
  let cliViewports: ViewportPreset[] | undefined;
  let cliOutDir: string | undefined;
  let cliMarkdownOut: string | undefined;
  let cliFailOn: FailOnMode | undefined;
  let cliOpen: boolean | undefined;
  let cliTimeoutMs: number | undefined;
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
      case '--routes':
        cliRoutes = parseRoutes(readValue());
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
        cliTimeoutMs = parseTimeout(readValue());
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

  const loadedConfig = resolveConfig({
    cwd,
    ...(cliConfigPath !== undefined ? { configPath: cliConfigPath } : {}),
    noConfig,
  });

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

  return {
    kind: 'run',
    baseUrl,
    headUrl,
    routes: cliRoutes ?? loadedConfig?.config.routes ?? ['/'],
    viewports: cliViewports ??
      loadedConfig?.config.viewports ?? [VIEWPORT_PRESETS.desktop, VIEWPORT_PRESETS.mobile],
    outDir,
    ...(markdownOut !== undefined ? { markdownOut } : {}),
    failOn: cliFailOn ?? loadedConfig?.config.failOn ?? 'regressions',
    open: cliOpen ?? loadedConfig?.config.open ?? (!isCI && isTTY),
    timeoutMs: cliTimeoutMs ?? loadedConfig?.config.timeout ?? DEFAULT_TIMEOUT_MS,
    json,
  };
}

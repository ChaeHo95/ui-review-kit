import {
  DEFAULT_TIMEOUT_MS,
  VIEWPORT_PRESETS,
  normalizeRoute,
  validateTargetUrl,
  type ViewportName,
  type ViewportPreset,
} from '@ui-review-kit/core';

export type FailOnMode = 'none' | 'regressions' | 'visual';

export type ParsedRunArgs = {
  kind: 'run';
  baseUrl: string;
  headUrl: string;
  routes: string[];
  viewports: ViewportPreset[];
  outDir: string;
  failOn: FailOnMode;
  open: boolean;
  timeoutMs: number;
  json: boolean;
};

export type ParsedCliArgs = { kind: 'help' } | { kind: 'version' } | ParsedRunArgs;

export type ParseArgsEnv = {
  isCI?: boolean;
  isTTY?: boolean;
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

  let rawBase: string | undefined;
  let rawHead: string | undefined;
  let rawRoutes = '/';
  let rawViewports = 'desktop,mobile';
  let outDir = '.ui-review-kit';
  let failOn: FailOnMode = 'regressions';
  let open: boolean = !isCI && isTTY;
  let timeoutMs = DEFAULT_TIMEOUT_MS;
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
        rawRoutes = readValue();
        break;
      case '--viewports':
        rawViewports = readValue();
        break;
      case '--out':
        outDir = readValue();
        break;
      case '--fail-on':
        failOn = parseFailOn(readValue());
        break;
      case '--timeout':
        timeoutMs = parseTimeout(readValue());
        break;
      case '--open':
        if (inlineValue !== undefined) {
          throw new CliUsageError('Flag "--open" does not accept a value.');
        }
        open = true;
        break;
      case '--no-open':
        if (inlineValue !== undefined) {
          throw new CliUsageError('Flag "--no-open" does not accept a value.');
        }
        open = false;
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

  if (!rawBase) {
    throw new CliUsageError('Missing required flag "--base <url>".');
  }
  if (!rawHead) {
    throw new CliUsageError('Missing required flag "--head <url>".');
  }

  let baseUrl: string;
  let headUrl: string;
  try {
    baseUrl = validateTargetUrl(rawBase, 'base');
    headUrl = validateTargetUrl(rawHead, 'head');
  } catch (error) {
    throw new CliUsageError(error instanceof Error ? error.message : String(error), {
      cause: error,
    });
  }

  return {
    kind: 'run',
    baseUrl,
    headUrl,
    routes: parseRoutes(rawRoutes),
    viewports: parseViewports(rawViewports),
    outDir,
    failOn,
    open,
    timeoutMs,
    json,
  };
}

import {
  closeSync,
  openSync,
  readSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  DEFAULT_CONCURRENCY,
  DEFAULT_TIMEOUT_MS,
  normalizeRoute,
  parseViewportSpec,
  runInspect,
  runReview,
  validateTargetUrl,
  type ViewportPreset,
} from '@ui-review-kit/core';
import { PNG } from 'pngjs';
import { z } from 'zod';
import { addViewport, type FailOnMode } from './config.js';
import {
  DEFAULT_READY_PATH,
  DEFAULT_READY_TIMEOUT_MS,
  withGitWorktreeServers,
} from './git-worktree.js';
import { buildAgentJsonSummary, buildInspectJsonSummary, classifyCliError } from './json-output.js';
import { CliUsageError } from './parse-args.js';
import { loadViewerTemplate, renderReportHtml } from './render-html.js';
import {
  DIFF_LEGEND,
  composeDiffOverlay,
  cropPng,
  findMaskRegions,
  findSizeChangeRects,
  resolveCropRect,
} from './visual-overlay.js';
import {
  imageKey,
  buildHashedCheckImageSlug,
  buildPrimaryCheckImageSlug,
  writeInspectImages,
  writeReportImages,
} from './write-images.js';

export type McpServerDeps = {
  maxImageFrameBytes?: number;
  cwd?: string;
  templatePath?: string;
  version?: string;
  runInspectFn?: typeof runInspect;
  runReviewFn?: typeof runReview;
  withGitWorktreeServersFn?: typeof withGitWorktreeServers;
};

type StoredImageKind = 'inspect' | 'base' | 'head' | 'diff';

const DEFAULT_OUT_DIR = '.ui-review-kit';
const VALID_VIEWPORT_SLUG = /^[a-zA-Z0-9_-]+$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function toMcpErrorResult(
  error: unknown,
  tool: 'inspect_url' | 'compare_urls' | 'compare_git_ref' | 'get_visual_diff',
) {
  const { error: failure } = classifyCliError(error);
  switch (failure.code) {
    case 'INVALID_ARGS':
      failure.hint = `Check the ${tool} input schema and correct the reported argument.`;
      break;
    case 'NAVIGATION_FAILED':
      failure.hint =
        tool === 'inspect_url'
          ? 'Check url and the requested route. Raise timeout only if the page needs more time.'
          : tool === 'compare_urls'
            ? 'Check baseUrl, headUrl and the requested route on both servers.'
            : 'Check the requested route on both servers and the navigation timeout.';
      break;
    case 'SERVER_START_FAILED':
      failure.hint = failure.hint
        .replaceAll('--serve-cmd', 'serveCmd')
        .replaceAll('--base-setup-cmd', 'baseSetupCmd')
        .replaceAll('--ready-timeout', 'readyTimeout')
        .replaceAll('--base-ref', 'baseRef')
        .replace(
          'pass explicit --base and --head URLs',
          'call compare_urls with baseUrl and headUrl',
        );
      break;
    case 'RUNTIME_ERROR':
      failure.hint = failure.message.startsWith('Failed to capture ')
        ? 'Check for stalled fonts or scripts. If capture needs more time, raise timeout in milliseconds.'
        : 'Check the reported cause and the out directory before you retry.';
      break;
  }
  return {
    isError: true as const,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(failure),
      },
    ],
  };
}

function parseMcpRoutes(routes?: string[]): string[] | undefined {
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
    const route = normalizeRoute(item);
    if (!seen.has(route)) {
      seen.add(route);
      normalized.push(route);
    }
  }
  return normalized;
}

function parseMcpViewports(viewports?: string[]): ViewportPreset[] | undefined {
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

function validateMcpMask(mask?: string[]): string[] | undefined {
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

function validateMcpStorageState(rawPath: string | undefined, cwd: string): string | undefined {
  if (rawPath === undefined) {
    return undefined;
  }
  if (rawPath.trim().length === 0) {
    throw new CliUsageError('"storageState" must be a non-empty file path.');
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

function validateMcpHeaders(raw?: Record<string, string>): Record<string, string> | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    const name = key.trim();
    if (name.length === 0 || /[\r\n:]/.test(name)) {
      throw new CliUsageError(`Invalid header name "${key}".`);
    }
    if (/[\r\n]/.test(value)) {
      throw new CliUsageError(`Header "${name}" value must not contain newline characters.`);
    }
    headers[name] = value;
  }
  return headers;
}

function determineReviewExitCode(
  status: 'pass' | 'warn' | 'fail',
  visualChanges: number,
  failOn: FailOnMode,
): 0 | 1 {
  if (failOn === 'none') {
    return 0;
  }
  if (failOn === 'visual') {
    return status === 'fail' || visualChanges > 0 ? 1 : 0;
  }
  return status === 'fail' ? 1 : 0;
}

function readStoredDimensions(file: string) {
  const header = Buffer.alloc(24);
  const fd = openSync(file, 'r');
  try {
    let offset = 0;
    while (offset < header.length) {
      const bytes = readSync(fd, header, offset, header.length - offset, offset);
      if (bytes === 0) return undefined;
      offset += bytes;
    }
    return readPngDimensions(header);
  } finally {
    closeSync(fd);
  }
}

function readPngDimensions(buffer: Buffer): { width: number; height: number } | undefined {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return undefined;
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (width <= 0 || height <= 0) {
    return undefined;
  }
  return { width, height };
}

function isContainedSingleFile(parentDir: string, candidatePath: string): boolean {
  const relative = path.relative(parentDir, candidatePath);
  return (
    relative.length > 0 &&
    !relative.startsWith('..') &&
    !path.isAbsolute(relative) &&
    !relative.includes(path.sep) &&
    !relative.includes('/') &&
    !relative.includes('\\')
  );
}

export function resolveVisualDiffImagePath(options: {
  cwd: string;
  outDir: string;
  route: string;
  viewport: string;
  kind: StoredImageKind;
}): { filePath: string; normalizedRoute: string; viewport: string } {
  const { cwd, outDir, route, viewport, kind } = options;

  if (route.includes('..') || route.includes('\0') || route.includes('\\')) {
    throw new CliUsageError('Invalid "route": path traversal sequences are not allowed.');
  }

  const trimmedViewport = viewport.trim();
  if (
    trimmedViewport.length === 0 ||
    trimmedViewport.includes('..') ||
    trimmedViewport.includes('\0') ||
    !VALID_VIEWPORT_SLUG.test(trimmedViewport)
  ) {
    throw new CliUsageError(
      `Invalid "viewport" "${viewport}". Use a valid viewport name without path separators.`,
    );
  }

  const normalizedRoute = normalizeRoute(route);
  const imagesDir = path.resolve(cwd, outDir, 'images');

  if (!existsSync(imagesDir)) {
    throw new CliUsageError(
      `Images directory not found at "${imagesDir}". Run inspect_url or compare_urls first.`,
    );
  }

  const realImagesDir = realpathSync(imagesDir);
  const primarySlug = buildPrimaryCheckImageSlug(normalizedRoute, trimmedViewport);
  const hashedSlug = buildHashedCheckImageSlug(normalizedRoute, trimmedViewport);
  const indexPath = path.join(realImagesDir, kind === 'inspect' ? 'inspect.json' : 'compare.json');
  const indexed = existsSync(indexPath);
  const slug = indexed
    ? z.record(z.string(), z.string()).parse(JSON.parse(readFileSync(indexPath, 'utf8')))[
        imageKey(normalizedRoute, trimmedViewport)
      ]
    : undefined;
  const candidateNames = slug
    ? [slug + '-' + kind + '.png']
    : [`${hashedSlug}-${kind}.png`, `${primarySlug}-${kind}.png`];

  for (const fileName of candidateNames) {
    const candidatePath = path.resolve(imagesDir, fileName);
    if (!isContainedSingleFile(imagesDir, candidatePath)) {
      throw new CliUsageError('Refused to access path outside the report images directory.');
    }
    if (!existsSync(candidatePath)) {
      continue;
    }

    const realCandidate = realpathSync(candidatePath);
    if (!isContainedSingleFile(realImagesDir, realCandidate)) {
      throw new CliUsageError('Refused to follow symlink outside the report images directory.');
    }

    const stats = statSync(realCandidate);
    if ((!indexed || slug) && stats.isFile()) {
      return { filePath: realCandidate, normalizedRoute, viewport: trimmedViewport };
    }
  }

  throw new CliUsageError(
    `Visual diff image not found for route "${normalizedRoute}" (${trimmedViewport}, ${kind}) in "${imagesDir}". Use a route and viewport name from the latest check in this directory.`,
  );
}

const inspectUrlInputSchema = {
  url: z.string().min(1).describe('Target http:// or https:// URL to inspect.'),
  routes: z.array(z.string().min(1)).optional().describe('Routes to check (default: ["/"]).'),
  colorScheme: z
    .enum(['light', 'dark'])
    .optional()
    .describe(
      'Color scheme the pages are asked to render through prefers-color-scheme (default: light). Run once per scheme with a new out directory to check both themes.',
    ),
  scrollPage: z
    .boolean()
    .optional()
    .describe(
      'Scroll each page to the bottom before capture so content that loads on scroll is included. Leave it off for pages that scroll without end.',
    ),
  crawl: z
    .boolean()
    .optional()
    .describe('Automatically discover same-origin links starting from routes.'),
  maxRoutes: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Maximum number of routes to check when crawl is true (default: 10).'),
  viewports: z
    .array(z.string().min(1))
    .optional()
    .describe('Viewport presets (desktop, mobile) or custom WxH / name:WxH values.'),
  mask: z
    .array(z.string().min(1))
    .optional()
    .describe('CSS selectors to mask during screenshot capture.'),
  storageState: z
    .string()
    .min(1)
    .optional()
    .describe('Path to a Playwright storageState JSON file for authenticated pages.'),
  headers: z
    .record(z.string(), z.string())
    .optional()
    .describe('Extra HTTP headers sent on every request (never returned in outputs).'),
  timeout: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Navigation timeout per route in milliseconds (default: 15000).'),
  concurrency: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Maximum concurrent route/viewport checks (default: 2).'),
  out: z
    .string()
    .min(1)
    .optional()
    .describe('Output directory for PNG screenshots (default: ".ui-review-kit").'),
};

const compareUrlsInputSchema = {
  baseUrl: z.string().min(1).describe('Base environment http:// or https:// URL.'),
  headUrl: z.string().min(1).describe('Head environment http:// or https:// URL.'),
  routes: z.array(z.string().min(1)).optional().describe('Routes to compare (default: ["/"]).'),
  colorScheme: z
    .enum(['light', 'dark'])
    .optional()
    .describe(
      'Color scheme the pages are asked to render through prefers-color-scheme (default: light). Run once per scheme with a new out directory to check both themes.',
    ),
  scrollPage: z
    .boolean()
    .optional()
    .describe(
      'Scroll each page to the bottom before capture so content that loads on scroll is included. Leave it off for pages that scroll without end.',
    ),
  crawl: z
    .boolean()
    .optional()
    .describe('Automatically discover same-origin links starting from routes.'),
  maxRoutes: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Maximum number of routes to compare when crawl is true (default: 10).'),
  viewports: z
    .array(z.string().min(1))
    .optional()
    .describe('Viewport presets (desktop, mobile) or custom WxH / name:WxH values.'),
  failOn: z
    .enum(['none', 'regressions', 'visual'])
    .optional()
    .describe('Failure policy for ok=false (default: "regressions").'),
  mask: z
    .array(z.string().min(1))
    .optional()
    .describe('CSS selectors to mask during screenshot capture.'),
  storageState: z
    .string()
    .min(1)
    .optional()
    .describe('Path to a Playwright storageState JSON file for authenticated pages.'),
  headers: z
    .record(z.string(), z.string())
    .optional()
    .describe('Extra HTTP headers sent on every request (never returned in outputs).'),
  timeout: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Navigation timeout per route in milliseconds (default: 15000).'),
  concurrency: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Maximum concurrent route/viewport checks (default: 2).'),
  visualMinRegionPixels: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      'Pixels at which one dense changed region counts as a visual change (default: 100). 0 uses the diff ratio only.',
    ),
  out: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Output directory for report.html, report.json, and images (default: ".ui-review-kit").',
    ),
};

const compareGitRefInputSchema = {
  baseRef: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Base git ref (branch, tag, or commit) to compare against working tree (default: "main").',
    ),
  serveCmd: z
    .string()
    .min(1)
    .describe('Shell command to start base and head servers. Supports PORT env var and {port}.'),
  baseSetupCmd: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Optional command run inside the temporary base worktree before starting the server.',
    ),
  readyPath: z
    .string()
    .min(1)
    .optional()
    .describe('HTTP path polled until both local servers respond 2xx-4xx (default: "/").'),
  readyTimeout: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Local server startup timeout in milliseconds (default: 30000).'),
  routes: z.array(z.string().min(1)).optional().describe('Routes to compare (default: ["/"]).'),
  colorScheme: z
    .enum(['light', 'dark'])
    .optional()
    .describe(
      'Color scheme the pages are asked to render through prefers-color-scheme (default: light). Run once per scheme with a new out directory to check both themes.',
    ),
  scrollPage: z
    .boolean()
    .optional()
    .describe(
      'Scroll each page to the bottom before capture so content that loads on scroll is included. Leave it off for pages that scroll without end.',
    ),
  crawl: z
    .boolean()
    .optional()
    .describe('Automatically discover same-origin links starting from routes.'),
  maxRoutes: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Maximum number of routes to compare when crawl is true (default: 10).'),
  viewports: z
    .array(z.string().min(1))
    .optional()
    .describe('Viewport presets (desktop, mobile) or custom WxH / name:WxH values.'),
  failOn: z
    .enum(['none', 'regressions', 'visual'])
    .optional()
    .describe('Failure policy for ok=false (default: "regressions").'),
  mask: z
    .array(z.string().min(1))
    .optional()
    .describe('CSS selectors to mask during screenshot capture.'),
  storageState: z
    .string()
    .min(1)
    .optional()
    .describe('Path to a Playwright storageState JSON file for authenticated pages.'),
  headers: z
    .record(z.string(), z.string())
    .optional()
    .describe('Extra HTTP headers sent on every request (never returned in outputs).'),
  timeout: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Navigation timeout per route in milliseconds (default: 15000).'),
  concurrency: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Maximum concurrent route/viewport checks (default: 2).'),
  visualMinRegionPixels: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      'Pixels at which one dense changed region counts as a visual change (default: 100). 0 uses the diff ratio only.',
    ),
  out: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Output directory for report.html, report.json, and images (default: ".ui-review-kit").',
    ),
  cwd: z
    .string()
    .min(1)
    .optional()
    .describe('Working directory inside the target git repository (default: server cwd).'),
};

const getVisualDiffInputSchema = {
  route: z.string().min(1).describe('Checked route path (for example "/" or "/pricing").'),
  viewport: z
    .string()
    .min(1)
    .describe('Viewport name used in the check (for example "desktop", "mobile", or "tablet").'),
  kind: z
    .enum(['inspect', 'base', 'head', 'diff', 'overlay'])
    .describe(
      'Image variant to return: inspect, base, head, diff (transparent mask), or overlay (mask and region outlines drawn over a faded grayscale head screenshot; best for locating a change).',
    ),
  region: z
    .union([z.number().int().min(0), z.literal('size')])
    .optional()
    .describe(
      'Index into the regions list of a compare check, or "size" for the area that only one screenshot covers after the page grew or shrank. Returns a 1:1 crop around that area instead of the full page.',
    ),
  out: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Use the absolute out returned by the check, especially when compare_git_ref uses cwd. Defaults to ".ui-review-kit".',
    ),
};

export function createMcpServer(deps: McpServerDeps = {}): McpServer {
  const cwd = deps.cwd ?? process.cwd();
  const version = deps.version ?? '0.7.19';
  const executeInspect = deps.runInspectFn ?? runInspect;
  const executeReview = deps.runReviewFn ?? runReview;
  const executeWorktreeServers = deps.withGitWorktreeServersFn ?? withGitWorktreeServers;

  const activeOutputs = new Set<string>();
  function reserveOutput(dir: string) {
    if (activeOutputs.has(dir))
      throw new CliUsageError(
        'A check is already writing to this directory. Wait or choose a different out.',
      );
    activeOutputs.add(dir);
    return () => activeOutputs.delete(dir);
  }
  const server = new McpServer(
    { name: 'ui-review-kit', version },
    {
      instructions: [
        'Use inspect_url for one server, compare_urls for two, or compare_git_ref for a trusted checkout and approved server commands.',
        'Choose a fresh absolute out directory per run. Read nextSteps and check captureWarnings before editing.',
        'Exit code 1 means the policy failed. Keep the evidence. For tool errors read code, message and hint.',
        'Call get_visual_diff with the returned out, route and viewport. Use kind inspect for inspections or overlay for comparisons.',
        'Share the screenshotPath or reportHtmlPath with the reviewer. Rerun the same check in a new directory after a fix.',
      ].join(' '),
    },
  );

  server.registerTool(
    'inspect_url',
    {
      title: 'Inspect single URL',
      description:
        'Quickly inspect a single running URL for horizontal overflow, broken images, console/hydration errors, and HTTP >= 400 network failures. Returns base64-free JSON evidence and saved PNG paths. Read nextSteps first.',
      annotations: { readOnlyHint: false, openWorldHint: true },
      inputSchema: inspectUrlInputSchema,
    },
    async (args) => {
      let release: (() => void) | undefined;
      try {
        let validatedUrl: string;
        try {
          validatedUrl = validateTargetUrl(args.url, 'target');
        } catch (error) {
          throw new CliUsageError(error instanceof Error ? error.message : String(error), {
            cause: error,
          });
        }

        const routes = parseMcpRoutes(args.routes);
        const viewports = parseMcpViewports(args.viewports);
        const mask = validateMcpMask(args.mask);
        const storageState = validateMcpStorageState(args.storageState, cwd);
        const headers = validateMcpHeaders(args.headers);
        const outDir = path.resolve(cwd, args.out ?? DEFAULT_OUT_DIR);
        release = reserveOutput(outDir);

        const report = await executeInspect({
          url: validatedUrl,
          timeoutMs: args.timeout ?? DEFAULT_TIMEOUT_MS,
          concurrency: args.concurrency ?? DEFAULT_CONCURRENCY,
          ...(routes !== undefined ? { routes } : {}),
          ...(args.crawl ? { crawl: true } : {}),
          ...(args.scrollPage ? { scrollPage: true } : {}),
          ...(args.colorScheme ? { colorScheme: args.colorScheme } : {}),
          ...(args.maxRoutes !== undefined ? { maxRoutes: args.maxRoutes } : {}),
          ...(viewports !== undefined ? { viewports } : {}),
          ...(mask !== undefined ? { mask } : {}),
          ...(storageState !== undefined ? { storageState } : {}),
          ...(headers !== undefined ? { headers } : {}),
        });

        mkdirSync(outDir, { recursive: true });
        const screenshotPaths = writeInspectImages(report, outDir);
        const exitCode: 0 | 1 = report.summary.status === 'fail' ? 1 : 0;
        const summaryPayload = buildInspectJsonSummary(report, exitCode, screenshotPaths);

        const responsePayload = {
          ok: summaryPayload.ok,
          exitCode,
          out: outDir,
          nextSteps: summaryPayload.nextSteps,
          status: report.summary.status,
          summary: report.summary,
          checks: summaryPayload.checks,
        };

        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify(responsePayload),
            },
          ],
        };
      } catch (error) {
        return toMcpErrorResult(error, 'inspect_url');
      } finally {
        release?.();
      }
    },
  );

  server.registerTool(
    'compare_urls',
    {
      title: 'Compare base and head URLs',
      description:
        'Compare a base URL against a head URL in Playwright for visual, layout, console, hydration, and network regressions. Writes report.html, report.json, and PNG diffs, and returns base64-free JSON evidence. Read nextSteps first, then visual.summary on each check: it says in plain words what differs and where.',
      annotations: { readOnlyHint: false, openWorldHint: true },
      inputSchema: compareUrlsInputSchema,
    },
    async (args) => {
      let release: (() => void) | undefined;
      try {
        let validatedBaseUrl: string;
        let validatedHeadUrl: string;
        try {
          validatedBaseUrl = validateTargetUrl(args.baseUrl, 'base');
          validatedHeadUrl = validateTargetUrl(args.headUrl, 'head');
        } catch (error) {
          throw new CliUsageError(error instanceof Error ? error.message : String(error), {
            cause: error,
          });
        }

        const routes = parseMcpRoutes(args.routes);
        const viewports = parseMcpViewports(args.viewports);
        const mask = validateMcpMask(args.mask);
        const storageState = validateMcpStorageState(args.storageState, cwd);
        const headers = validateMcpHeaders(args.headers);
        const failOn: FailOnMode = args.failOn ?? 'regressions';
        const outDir = path.resolve(cwd, args.out ?? DEFAULT_OUT_DIR);
        release = reserveOutput(outDir);
        const templateHtml = loadViewerTemplate(deps.templatePath);

        const report = await executeReview({
          baseUrl: validatedBaseUrl,
          headUrl: validatedHeadUrl,
          timeoutMs: args.timeout ?? DEFAULT_TIMEOUT_MS,
          concurrency: args.concurrency ?? DEFAULT_CONCURRENCY,
          ...(args.visualMinRegionPixels !== undefined
            ? { visualMinRegionPixels: args.visualMinRegionPixels }
            : {}),
          ...(routes !== undefined ? { routes } : {}),
          ...(args.crawl ? { crawl: true } : {}),
          ...(args.scrollPage ? { scrollPage: true } : {}),
          ...(args.colorScheme ? { colorScheme: args.colorScheme } : {}),
          ...(args.maxRoutes !== undefined ? { maxRoutes: args.maxRoutes } : {}),
          ...(viewports !== undefined ? { viewports } : {}),
          ...(mask !== undefined ? { mask } : {}),
          ...(storageState !== undefined ? { storageState } : {}),
          ...(headers !== undefined ? { headers } : {}),
        });

        mkdirSync(outDir, { recursive: true });
        const imagePaths = writeReportImages(
          report,
          outDir,
          renderReportHtml(templateHtml, report, failOn),
        );
        const reportJsonPath = path.join(outDir, 'report.json');
        const reportHtmlPath = path.join(outDir, 'report.html');

        const exitCode = determineReviewExitCode(
          report.summary.status,
          report.summary.visualChanges,
          failOn,
        );
        const summaryPayload = buildAgentJsonSummary(
          report,
          reportJsonPath,
          reportHtmlPath,
          exitCode,
          imagePaths,
        );

        const responsePayload = {
          ok: summaryPayload.ok,
          exitCode,
          out: outDir,
          nextSteps: summaryPayload.nextSteps,
          status: report.summary.status,
          summary: report.summary,
          reportHtmlPath,
          reportJsonPath,
          checks: summaryPayload.checks,
        };

        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify(responsePayload),
            },
          ],
        };
      } catch (error) {
        return toMcpErrorResult(error, 'compare_urls');
      } finally {
        release?.();
      }
    },
  );

  server.registerTool(
    'compare_git_ref',
    {
      title: 'Compare git ref against working tree',
      description:
        'Automatically check out a base git ref in a temporary git worktree, start local base and head servers using serveCmd, compare visual/layout/console/network changes, write report.html/report.json/PNGs, and clean up servers and worktree. Read nextSteps first, then visual.summary on each check.',
      annotations: { readOnlyHint: false, openWorldHint: true },
      inputSchema: compareGitRefInputSchema,
    },
    async (args) => {
      let release: (() => void) | undefined;
      try {
        const targetCwd = args.cwd !== undefined ? path.resolve(cwd, args.cwd) : cwd;
        const baseRef = (args.baseRef ?? 'main').trim();
        if (baseRef.length === 0) {
          throw new CliUsageError('"baseRef" must be a non-empty git ref.');
        }
        const serveCmd = args.serveCmd.trim();
        if (serveCmd.length === 0) {
          throw new CliUsageError('"serveCmd" must be a non-empty shell command.');
        }

        const routes = parseMcpRoutes(args.routes);
        const viewports = parseMcpViewports(args.viewports);
        const mask = validateMcpMask(args.mask);
        const storageState = validateMcpStorageState(args.storageState, targetCwd);
        const headers = validateMcpHeaders(args.headers);
        const failOn: FailOnMode = args.failOn ?? 'regressions';
        const outDir = path.resolve(targetCwd, args.out ?? DEFAULT_OUT_DIR);
        release = reserveOutput(outDir);
        const readyPath = normalizeRoute(args.readyPath ?? DEFAULT_READY_PATH);
        const readyTimeoutMs = args.readyTimeout ?? DEFAULT_READY_TIMEOUT_MS;
        const templateHtml = loadViewerTemplate(deps.templatePath);

        const report = await executeWorktreeServers(
          {
            cwd: targetCwd,
            baseRef,
            serveCmd,
            ...(args.baseSetupCmd !== undefined ? { baseSetupCmd: args.baseSetupCmd } : {}),
            readyPath,
            readyTimeoutMs,
          },
          ({ baseUrl, headUrl }) =>
            executeReview({
              baseUrl,
              headUrl,
              timeoutMs: args.timeout ?? DEFAULT_TIMEOUT_MS,
              concurrency: args.concurrency ?? DEFAULT_CONCURRENCY,
              ...(args.visualMinRegionPixels !== undefined
                ? { visualMinRegionPixels: args.visualMinRegionPixels }
                : {}),
              ...(routes !== undefined ? { routes } : {}),
              ...(args.crawl ? { crawl: true } : {}),
              ...(args.scrollPage ? { scrollPage: true } : {}),
              ...(args.colorScheme ? { colorScheme: args.colorScheme } : {}),
              ...(args.maxRoutes !== undefined ? { maxRoutes: args.maxRoutes } : {}),
              ...(viewports !== undefined ? { viewports } : {}),
              ...(mask !== undefined ? { mask } : {}),
              ...(storageState !== undefined ? { storageState } : {}),
              ...(headers !== undefined ? { headers } : {}),
            }),
        );

        mkdirSync(outDir, { recursive: true });
        const imagePaths = writeReportImages(
          report,
          outDir,
          renderReportHtml(templateHtml, report, failOn),
        );
        const reportJsonPath = path.join(outDir, 'report.json');
        const reportHtmlPath = path.join(outDir, 'report.html');

        const exitCode = determineReviewExitCode(
          report.summary.status,
          report.summary.visualChanges,
          failOn,
        );
        const summaryPayload = buildAgentJsonSummary(
          report,
          reportJsonPath,
          reportHtmlPath,
          exitCode,
          imagePaths,
        );

        const responsePayload = {
          ok: summaryPayload.ok,
          exitCode,
          out: outDir,
          nextSteps: summaryPayload.nextSteps,
          status: report.summary.status,
          baseRef,
          summary: report.summary,
          reportHtmlPath,
          reportJsonPath,
          checks: summaryPayload.checks,
        };

        return {
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify(responsePayload),
            },
          ],
        };
      } catch (error) {
        return toMcpErrorResult(error, 'compare_git_ref');
      } finally {
        release?.();
      }
    },
  );

  server.registerTool(
    'get_visual_diff',
    {
      title: 'Get visual diff image',
      description:
        'Load a saved PNG screenshot (inspect, base, head, diff, or a composed overlay) from <out>/images/ for a specific route and viewport so a multimodal agent can inspect the rendered UI directly. Use kind "overlay" to see where pixels changed, "region" with an index to zoom into one changed area at 1:1, and "region": "size" to zoom into the area a page gained or lost.',
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: getVisualDiffInputSchema,
    },
    async (args, { requestId }) => {
      try {
        const stored = (kind: StoredImageKind) =>
          resolveVisualDiffImagePath({
            cwd,
            outDir: args.out ?? DEFAULT_OUT_DIR,
            route: args.route,
            viewport: args.viewport,
            kind,
          });

        if (args.kind === 'inspect' && args.region !== undefined) {
          throw new CliUsageError('"region" is only available for compare images, not "inspect".');
        }

        const resolved = stored(args.kind === 'overlay' ? 'diff' : args.kind);
        let buffer: Buffer = readFileSync(resolved.filePath);
        let regions: ReturnType<typeof findMaskRegions> | undefined;
        let sizeChange: ReturnType<typeof findSizeChangeRects> | undefined;
        let crop: ReturnType<typeof resolveCropRect>;
        let composedFrom: string[] | undefined;

        if (args.kind === 'diff' && args.region === undefined) {
          // Region metadata is a convenience here, so an unreadable mask still returns the file.
          try {
            regions = findMaskRegions(PNG.sync.read(buffer));
          } catch {
            regions = undefined;
          }
        } else if (args.kind === 'overlay' || args.region !== undefined) {
          const diffPng = PNG.sync.read(
            args.kind === 'overlay' || args.kind === 'diff'
              ? buffer
              : readFileSync(stored('diff').filePath),
          );
          let image: PNG | undefined;

          if (args.kind === 'overlay') {
            const headPath = stored('head').filePath;
            const basePath = stored('base').filePath;
            const base = PNG.sync.read(readFileSync(basePath));
            const head = PNG.sync.read(readFileSync(headPath));
            const composed = composeDiffOverlay(base, head, diffPng);
            sizeChange = findSizeChangeRects(base, head);
            image = composed.png;
            regions = composed.regions;
            composedFrom = [headPath, resolved.filePath];
          } else {
            regions = findMaskRegions(diffPng);
            const baseSize =
              args.kind === 'base'
                ? readPngDimensions(buffer)
                : readStoredDimensions(stored('base').filePath);
            const headSize =
              args.kind === 'head'
                ? readPngDimensions(buffer)
                : readStoredDimensions(stored('head').filePath);
            sizeChange = baseSize && headSize ? findSizeChangeRects(baseSize, headSize) : [];
          }

          if (args.region !== undefined) {
            const region = args.region === 'size' ? sizeChange[0] : regions[args.region];
            if (!region) {
              throw new CliUsageError(
                args.region === 'size'
                  ? 'Base and head have the same size, so there is no size change to crop to.'
                  : regions.length === 0
                    ? `This check has no changed region to crop to.${sizeChange.length > 0 ? ' The page changed size: request "region": "size" to see that area.' : ''}`
                    : `Invalid "region" ${args.region}. This check has ${regions.length} changed region(s), indexed from 0.`,
              );
            }
            image ??= args.kind === 'diff' ? diffPng : PNG.sync.read(buffer);
            crop = resolveCropRect(region, image);
            if (!crop) {
              throw new CliUsageError(
                `Region ${args.region} lies outside the ${args.kind} screenshot (${image.width}x${image.height}). Request kind "overlay", which covers both screenshots.`,
              );
            }
            image = cropPng(image, crop);
          }

          if (image) {
            buffer = PNG.sync.write(image);
          }
        }

        const dimensions = readPngDimensions(buffer);
        const imageBlock = { type: 'image' as const, data: '', mimeType: 'image/png' as const };
        const result = {
          content: [
            imageBlock,
            {
              type: 'text' as const,
              text: JSON.stringify({
                ...(composedFrom ? { composedFrom } : { path: resolved.filePath }),
                route: resolved.normalizedRoute,
                viewport: resolved.viewport,
                kind: args.kind,
                bytes: buffer.length,
                ...(dimensions !== undefined ? dimensions : {}),
                ...(crop ? { crop } : {}),
                ...(regions ? { regions } : {}),
                ...(sizeChange && sizeChange.length > 0 ? { sizeChange } : {}),
                ...(args.kind === 'overlay' ? { legend: DIFF_LEGEND } : {}),
              }),
            },
          ],
        };
        if (deps.maxImageFrameBytes !== undefined) {
          // Base64 needs no JSON escapes. Count the envelope and newline before encoding.
          const frame = JSON.stringify({ jsonrpc: '2.0', id: requestId, result });
          const bytes = Buffer.byteLength(frame) + 4 * Math.ceil(buffer.length / 3) + 1;
          if (bytes > deps.maxImageFrameBytes) {
            const failure = {
              code: 'RUNTIME_ERROR',
              message:
                'The image response needs ' +
                bytes +
                ' bytes and exceeds the stdio limit of ' +
                deps.maxImageFrameBytes +
                ' bytes.',
              hint:
                args.kind === 'inspect'
                  ? 'Open the saved inspection PNG locally.'
                  : 'Request a smaller region from visual.regions or open the saved report locally.',
            };
            return {
              isError: true,
              content: [{ type: 'text' as const, text: JSON.stringify(failure) }],
            };
          }
        }
        imageBlock.data = buffer.toString('base64');
        return result;
      } catch (error) {
        return toMcpErrorResult(error, 'get_visual_diff');
      }
    },
  );

  return server;
}

export async function startMcpStdioServer(deps: McpServerDeps = {}): Promise<void> {
  // Guard stdout against accidental console.log/info/warn writes that would break JSON-RPC framing.
  const writeStderr = (...args: unknown[]): void => {
    console.error(...args);
  };
  console.log = writeStderr;
  console.info = writeStderr;
  console.warn = writeStderr;

  const limit = Number(process.env['UI_REVIEW_KIT_MCP_MAX_IMAGE_FRAME_BYTES']);
  const server = createMcpServer({
    ...deps,
    maxImageFrameBytes: Number.isSafeInteger(limit) && limit > 0 ? limit : 10 * 1024 * 1024,
  });
  const transport = new StdioServerTransport();

  await server.connect(transport);

  await new Promise<void>((resolve) => {
    const shutdown = (): void => {
      void server.close().finally(() => resolve());
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    transport.onclose = () => resolve();
  });
}

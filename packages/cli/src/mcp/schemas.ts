import { z } from 'zod';

export const inspectUrlInputSchema = {
  url: z.string().min(1).describe('Target http:// or https:// URL to inspect.'),
  routes: z
    .array(z.string().min(1))
    .optional()
    .describe('Paths to check below url, such as "/pricing" (default: the page that url names).'),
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

export const compareUrlsInputSchema = {
  baseUrl: z.string().min(1).describe('Base environment http:// or https:// URL.'),
  headUrl: z.string().min(1).describe('Head environment http:// or https:// URL.'),
  routes: z
    .array(z.string().min(1))
    .optional()
    .describe(
      'Paths to compare below each URL, such as "/pricing" (default: the page that the URLs name).',
    ),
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
    .describe(
      'Maximum concurrent route/viewport checks (default: 2). Each check loads base and head together. Use 1 to load one page at a time.',
    ),
  visualMinRegionPixels: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      'Pixels at which one dense changed region or one repeated faint color change counts as a visual change (default: 100). 0 uses the diff ratio only.',
    ),
  out: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Output directory for report.html, report.json, and images (default: ".ui-review-kit").',
    ),
};

export const compareGitRefInputSchema = {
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
    .describe(
      'Maximum concurrent route/viewport checks (default: 2). Each check loads base and head together. Use 1 to load one page at a time.',
    ),
  visualMinRegionPixels: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      'Pixels at which one dense changed region or one repeated faint color change counts as a visual change (default: 100). 0 uses the diff ratio only.',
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

export const getVisualDiffInputSchema = {
  route: z
    .string()
    .min(1)
    .describe(
      'Checked route path (for example "/" or "/pricing"). For an audit, the path and query of the audited url.',
    ),
  viewport: z
    .string()
    .min(1)
    .describe('Viewport name used in the check (for example "desktop", "mobile", or "tablet").'),
  kind: z
    .enum(['inspect', 'audit', 'base', 'head', 'diff', 'overlay'])
    .describe(
      'Image variant to return: inspect, audit (the screenshot of audit_url), base, head, diff (transparent mask), or overlay (mask and region outlines drawn over a faded grayscale head screenshot; best for locating a change).',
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

export const auditUrlInputSchema = {
  url: z
    .string()
    .min(1)
    .describe('Final http:// or https:// URL of the page, without credentials.'),
  viewports: z
    .array(z.string().min(1))
    .optional()
    .describe(
      'Viewport presets (desktop, mobile) or custom WxH / name:WxH values. Both presets run by default.',
    ),
  failOn: z
    .enum(['none', 'accessibility'])
    .optional()
    .describe('Set ok=false for any confirmed accessibility violation (default: "none").'),
  colorScheme: z
    .enum(['light', 'dark'])
    .optional()
    .describe('Color scheme the page is asked to render through prefers-color-scheme.'),
  storageState: z
    .string()
    .min(1)
    .optional()
    .describe('Path to a Playwright storageState JSON file for authenticated pages.'),
  headers: z
    .record(z.string(), z.string())
    .optional()
    .describe('Extra HTTP headers sent on every request (never returned in outputs).'),
  out: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Output directory for audit.html, audit.json, and images (default: ".ui-review-kit").',
    ),
};

export const runScenarioInputSchema = {
  plan: z
    .string()
    .min(1)
    .describe(
      'Path to a scenario plan JSON file with base, head, routes, viewports and roles. State paths inside the plan are relative to it.',
    ),
  colorScheme: z
    .enum(['light', 'dark'])
    .optional()
    .describe('Color scheme every role renders through prefers-color-scheme (default: light).'),
  out: z
    .string()
    .min(1)
    .optional()
    .describe('Output directory. Each role gets a folder in it (default: ".ui-review-kit").'),
};

export const compareHistoryInputSchema = {
  reports: z
    .array(z.string().min(1))
    .min(2)
    .describe(
      'Paths of report.json files from comparisons, oldest first. A relative path starts at the server working directory.',
    ),
};

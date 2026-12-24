import { validateHeaderName, validateHeaderValue } from 'node:http';
import path from 'node:path';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { parseArgs } from 'node:util';
import {
  closeContext,
  DEFAULT_VIEWPORTS,
  endWithin,
  hashRouteWarning,
  inspectDesign,
  waitForAuditPage,
  expiredCookieWarning,
  launchReviewBrowser,
  readStorageState,
  StorageStateError,
  MissingChromiumError,
  normalizeRoute,
  validateTargetUrl,
  type ViewportPreset,
} from '@ui-review-kit/core';
import type { AxeBuilder } from '@axe-core/playwright';
import type { CliIo } from './index.js';
import { readConfigColorScheme } from './config.js';
import { parseHeaderEntry } from './cli-args/validators.js';
import { assertOutputs } from './output-folder.js';
import { CliUsageError, parseColorScheme, parseViewports } from './parse-args.js';
import { renderAudit } from './render-audit.js';
import { finishBeforeStop } from './stop-signals.js';
import { AUDIT_INDEX, imageKey } from './write-images.js';

/** The analysis of a page with 60,000 elements takes more than a minute. */
const AXE_LIMIT_MS = 300_000;

type AxeResult = Awaited<ReturnType<AxeBuilder['analyze']>>;
function findings(items: AxeResult['violations']) {
  return items.map(({ id, impact, help, helpUrl, tags, nodes }) => ({
    id,
    impact,
    help,
    helpUrl,
    criteria: tags.filter((tag) => /^wcag\d/.test(tag)),
    affected: nodes.length,
    targets: nodes.slice(0, 10).map((node) =>
      node.target
        .flat()
        .map((part) => part.replace(/\[[^\]]*\]/g, '[attribute]').replace(/https?:\S+/gi, '[url]'))
        .join(' > '),
    ),
  }));
}
export const manualChecks = [
  'Follow the main task with the keyboard. Check focus order, visibility, dialogs, and escape routes.',
  'Use a screen reader to check names, reading order, announcements, forms, and errors.',
  'Check zoom, reflow, text spacing, touch targets, and motion preferences.',
  'Check whether labels, alternatives, and instructions convey the intended meaning.',
  'Review hierarchy, balance, visual rhythm, brand consistency, and the primary action.',
  'Repeat for signed-in, empty, loading, error, and interactive states.',
];

const hints = {
  options:
    'Check audit options. Use one URL, --fail-on none or accessibility and --color-scheme light or dark.',
  header: 'Check --header. Use --header "Name:Value" and repeat it for more headers.',
  config: 'Check "colorScheme" in ui-review-kit.config.json. Use "light" or "dark".',
  url: 'Provide an HTTP or HTTPS URL without credentials.',
  viewport: 'Check --viewports. Use desktop, mobile, WxH or name:WxH.',
  busy: 'Another audit is using this output directory. If none is running, delete the folder .audit-in-progress in it or use a different --out directory.',
  output: 'Check available space and write access to the output directory.',
  browser: 'Check the Playwright installation and install Chromium.',
  state: 'Check the storage state file and Chromium context settings.',
  navigation: 'Check the HTTP response, server availability and sign-in state.',
  destination: 'Unexpected destination. Check redirects and sign-in state.',
  capture: 'Check that the page responds and the screenshot directory is writable.',
  axe: 'Accessibility analysis failed. Verify the page is stable and retry.',
};
export type AuditProgress = { step: keyof typeof hints };
/** Says what is wrong with a saved sign-in state without naming the file. */
export function storageStateAdvice(error: StorageStateError) {
  return `Storage state file ${error.problem}. Save the signed-in state again with Playwright storageState() and pass that file.`;
}
/** Reads the repeated --header values. The last value wins for a repeated name. */
function readHeaders(entries: string[] | undefined): Record<string, string> | undefined {
  if (!entries) return undefined;
  const headers: Record<string, string> = {};
  for (const entry of entries) {
    const { name, value } = parseHeaderEntry(entry);
    headers[name] = value;
  }
  return headers;
}
function verifyDestination(url: string, target: URL) {
  const actual = new URL(url);
  if (
    actual.origin !== target.origin ||
    actual.pathname.replace(/\/$/, '') !== target.pathname.replace(/\/$/, '')
  )
    throw Error('Unexpected destination');
}

export type AuditOptions = {
  url: string;
  /** Absolute path of the output directory. */
  outDir: string;
  viewports?: ViewportPreset[];
  /** Absolute path of a saved sign-in state. */
  storageState?: string;
  headers?: Record<string, string>;
  colorScheme?: 'light' | 'dark';
  failOnAccessibility: boolean;
};

async function audit(argv: string[], cwd: string, progress: AuditProgress) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: 'string', default: '.ui-review-kit' },
      viewports: { type: 'string' },
      'storage-state': { type: 'string' },
      header: { type: 'string', multiple: true },
      'fail-on': { type: 'string', default: 'none' },
      'color-scheme': { type: 'string' },
      json: { type: 'boolean' },
    },
  });
  if (
    positionals.length !== 1 ||
    !values.out.trim() ||
    !['none', 'accessibility'].includes(values['fail-on']) ||
    values['storage-state']?.trim() === ''
  )
    throw Error('Invalid options');
  const cliColorScheme =
    values['color-scheme'] === undefined ? undefined : parseColorScheme(values['color-scheme']);
  progress.step = 'header';
  const headers = readHeaders(values.header);
  progress.step = 'config';
  const colorScheme = cliColorScheme ?? readConfigColorScheme(cwd);
  progress.step = 'viewport';
  const viewports = values.viewports === undefined ? undefined : parseViewports(values.viewports);
  return performAudit(
    {
      url: positionals[0] as string,
      outDir: path.resolve(cwd, values.out),
      failOnAccessibility: values['fail-on'] === 'accessibility',
      ...(viewports ? { viewports } : {}),
      ...(values['storage-state']
        ? { storageState: path.resolve(cwd, values['storage-state']) }
        : {}),
      ...(headers ? { headers } : {}),
      ...(colorScheme ? { colorScheme } : {}),
    },
    progress,
  );
}

/** Runs one audit for the CLI and for `audit_url`. `progress` says which step an error belongs to. */
export async function performAudit(options: AuditOptions, progress: AuditProgress) {
  const { outDir: out, storageState, headers, colorScheme, failOnAccessibility } = options;
  progress.step = 'url';
  const target = new URL(validateTargetUrl(options.url, 'audit'));
  if (target.username || target.password) throw Error('Invalid URL');
  progress.step = 'header';
  for (const [name, value] of Object.entries(headers ?? {})) {
    validateHeaderName(name);
    validateHeaderValue(name, value);
  }
  // A damaged sign-in state must stop the audit before a browser starts.
  progress.step = 'state';
  const expired = expiredCookieWarning(
    storageState === undefined ? undefined : readStorageState(storageState),
    [target.href],
  );
  progress.step = 'output';
  assertOutputs(out, ['audit.json', 'audit.html']);
  mkdirSync(out, { recursive: true });
  const stage = path.join(out, '.audit-in-progress');
  try {
    mkdirSync(stage, { mode: 0o700 });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
      progress.step = 'busy';
    throw error;
  }
  try {
    const report = await collectAudit(
      target,
      options.viewports ?? DEFAULT_VIEWPORTS,
      out,
      storageState,
      stage,
      failOnAccessibility,
      progress,
      colorScheme,
      expired,
      headers,
    );
    progress.step = 'output';
    return { report, text: finishBeforeStop(() => publishAudit(report, stage, target)) };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
async function collectAudit(
  target: URL,
  sizes: ViewportPreset[],
  out: string,
  storageState: string | undefined,
  stage: string,
  failOnAccessibility: boolean,
  progress: AuditProgress,
  colorScheme?: 'light' | 'dark',
  expired?: string,
  headers?: Record<string, string>,
) {
  progress.step = 'browser';
  const { AxeBuilder } = await import('@axe-core/playwright');
  const browser = await launchReviewBrowser();
  const checks = [];
  try {
    for (const viewport of sizes) {
      progress.step = 'state';
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        storageState,
        ...(colorScheme ? { colorScheme } : {}),
        ...(headers ? { extraHTTPHeaders: headers } : {}),
      });
      try {
        const page = await context.newPage();
        progress.step = 'navigation';
        const response = await page.goto(target.href, { waitUntil: 'load', timeout: 20000 });
        if (!response?.ok()) throw Error('HTTP error');
        progress.step = 'destination';
        verifyDestination(page.url(), target);
        progress.step = 'capture';
        const loadingWarning = await waitForAuditPage(page);
        progress.step = 'destination';
        verifyDestination(page.url(), target);
        progress.step = 'capture';
        const design = await inspectDesign(page);
        const screenshotPath = path.join(out, 'images', 'audit-' + (checks.length + 1) + '.png');
        // The timeout of Playwright does not bound every moment of a capture.
        const captured = page.screenshot({
          path: path.join(stage, path.basename(screenshotPath)),
          fullPage: true,
          animations: 'disabled',
          timeout: 15000,
        });
        await endWithin(captured, 20000);
        progress.step = 'axe';
        const result = await endWithin(new AxeBuilder({ page }).analyze(), AXE_LIMIT_MS);
        progress.step = 'destination';
        verifyDestination(page.url(), target);
        const warning = [expired, loadingWarning, hashRouteWarning(target, new URL(page.url()))]
          .filter(Boolean)
          .join(' ');
        checks.push({
          ...(warning ? { warning } : {}),
          viewport,
          screenshotPath,
          design,
          accessibility: {
            engine: result.testEngine,
            violations: findings(result.violations),
            incomplete: findings(result.incomplete),
            passed: result.passes.length,
            inapplicable: result.inapplicable.length,
          },
        });
      } finally {
        await closeContext(context);
      }
    }
  } finally {
    await browser.close();
  }
  const exitCode: 0 | 1 =
    failOnAccessibility && checks.some((c) => c.accessibility.violations.length) ? 1 : 0;
  return {
    exitCode,
    ...(colorScheme ? { colorScheme } : {}),
    checks,
    manualChecks,
    reportHtmlPath: path.join(out, 'audit.html'),
    reportJsonPath: path.join(out, 'audit.json'),
  };
}
export type AuditReport = Awaited<ReturnType<typeof collectAudit>>;
function previousImages(report: AuditReport) {
  const file = report.reportJsonPath;
  if (!existsSync(file)) return [];
  let old: unknown;
  try {
    old = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) return [];
    throw error;
  }
  if (!old || typeof old !== 'object' || !('checks' in old) || !Array.isArray(old.checks))
    return [];
  const extra: string[] = [];
  for (const [i, item] of old.checks.entries()) {
    const expected = path.join(path.dirname(file), 'images', 'audit-' + (i + 1) + '.png');
    if (i >= report.checks.length && item?.screenshotPath === expected) extra.push(expected);
  }
  return extra;
}

function publishAudit(report: AuditReport, stage: string, target: URL) {
  const out = path.dirname(report.reportJsonPath);
  const indexPath = path.join(out, 'images', AUDIT_INDEX);
  const route = normalizeRoute(target.pathname + target.search);
  // The key is a hash, so the index does not repeat a query string.
  const index = report.checks.map((check) => [
    imageKey(route, check.viewport.name),
    path.basename(check.screenshotPath, '.png'),
  ]);
  writeFileSync(path.join(stage, AUDIT_INDEX), JSON.stringify(Object.fromEntries(index)));
  const text = JSON.stringify(report);
  writeFileSync(path.join(stage, 'audit.html'), renderAudit(report, stage));
  writeFileSync(path.join(stage, 'audit.json'), text);
  const files = [
    ...report.checks.map((c) => c.screenshotPath),
    indexPath,
    report.reportHtmlPath,
    report.reportJsonPath,
  ];
  const obsolete = previousImages(report);
  mkdirSync(path.join(out, 'images'), { recursive: true });
  const saved = new Map<string, string>();
  const installed: string[] = [];
  try {
    for (const file of [...files, ...obsolete]) {
      if (!existsSync(file)) continue;
      if (!lstatSync(file).isFile()) throw Error('Expected a regular file');
      const backup = path.join(stage, 'old-' + saved.size);
      renameSync(file, backup);
      saved.set(file, backup);
    }
    for (const file of files) {
      renameSync(path.join(stage, path.basename(file)), file);
      installed.push(file);
    }
  } catch (error) {
    for (const file of installed) rmSync(file, { force: true });
    for (const [file, backup] of saved) renameSync(backup, file);
    throw error;
  }
  return text;
}

export function auditErrorText(cause: unknown, progress: AuditProgress): string {
  if (cause instanceof MissingChromiumError) return cause.message;
  if (cause instanceof StorageStateError) return storageStateAdvice(cause);
  // Its text names only the path. The errors of other steps can repeat a value from the command.
  if (progress.step === 'output' && cause instanceof CliUsageError) return cause.message;
  return hints[progress.step];
}

export async function runAudit(argv: string[], io: CliIo): Promise<0 | 1 | 2> {
  const json = argv.includes('--json');
  const progress: AuditProgress = { step: 'options' };
  try {
    const { report, text } = await audit(argv, io.env?.cwd ?? process.cwd(), progress);
    io.stdout(
      json
        ? text
        : [
            ...report.checks.map(
              (c) =>
                c.viewport.name +
                ' | ' +
                c.accessibility.violations.length +
                ' violations, ' +
                c.accessibility.incomplete.length +
                ' incomplete rules, ' +
                c.design.length +
                ' design observations' +
                (c.warning ? ' | ' + c.warning : ''),
            ),
            report.reportHtmlPath,
          ].join('\n'),
    );
    return report.exitCode;
  } catch (cause) {
    const error = auditErrorText(cause, progress);
    if (json) io.stdout(JSON.stringify({ exitCode: 2, error }));
    else io.stderr(error);
    return 2;
  }
}

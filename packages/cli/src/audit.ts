import path from 'node:path';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { parseArgs } from 'node:util';
import {
  DEFAULT_VIEWPORTS,
  inspectDesign,
  launchReviewBrowser,
  validateTargetUrl,
} from '@ui-review-kit/core';
import type { AxeBuilder } from '@axe-core/playwright';
import type { CliIo } from './index.js';
import { parseViewports } from './parse-args.js';
import { renderAudit } from './render-audit.js';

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

async function audit(argv: string[], cwd: string) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: 'string', default: '.ui-review-kit' },
      viewports: { type: 'string' },
      'storage-state': { type: 'string' },
      'fail-on': { type: 'string', default: 'none' },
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
  const target = new URL(validateTargetUrl(positionals[0], 'audit'));
  if (target.username || target.password) throw Error('Invalid URL');
  const sizes =
    values.viewports === undefined ? DEFAULT_VIEWPORTS : parseViewports(values.viewports);
  const out = path.resolve(cwd, values.out);
  const storageState = values['storage-state']
    ? path.resolve(cwd, values['storage-state'])
    : undefined;
  mkdirSync(out, { recursive: true });
  const stage = mkdtempSync(path.join(out, '.audit-'));
  try {
    const report = await collectAudit(
      target,
      sizes,
      out,
      storageState,
      stage,
      values['fail-on'] === 'accessibility',
    );
    return { report, text: publishAudit(report, stage) };
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
async function collectAudit(
  target: URL,
  sizes: ReturnType<typeof parseViewports>,
  out: string,
  storageState: string | undefined,
  stage: string,
  failOnAccessibility: boolean,
) {
  const { AxeBuilder } = await import('@axe-core/playwright');
  const browser = await launchReviewBrowser();
  const checks = [];
  try {
    for (const viewport of sizes) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        storageState,
      });
      try {
        const page = await context.newPage();
        const response = await page.goto(target.href, { waitUntil: 'load', timeout: 20000 });
        if (
          !response?.ok() ||
          new URL(page.url()).origin !== target.origin ||
          new URL(page.url()).pathname.replace(/\/$/, '') !== target.pathname.replace(/\/$/, '')
        )
          throw Error('Unexpected destination');
        const design = await inspectDesign(page);
        const screenshotPath = path.join(out, 'images', 'audit-' + (checks.length + 1) + '.png');
        await page.screenshot({
          path: path.join(stage, path.basename(screenshotPath)),
          fullPage: true,
          animations: 'disabled',
          timeout: 15000,
        });
        const result = await new AxeBuilder({ page }).analyze();
        checks.push({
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
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  const exitCode: 0 | 1 =
    failOnAccessibility && checks.some((c) => c.accessibility.violations.length) ? 1 : 0;
  return {
    exitCode,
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

function publishAudit(report: AuditReport, stage: string) {
  const out = path.dirname(report.reportJsonPath);
  const text = JSON.stringify(report);
  writeFileSync(path.join(stage, 'audit.html'), renderAudit(report, stage));
  writeFileSync(path.join(stage, 'audit.json'), text);
  const files = [
    ...report.checks.map((c) => c.screenshotPath),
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

export async function runAudit(argv: string[], io: CliIo): Promise<0 | 1 | 2> {
  const json = argv.includes('--json');
  try {
    const { report, text } = await audit(argv, io.env?.cwd ?? process.cwd());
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
                ' design observations',
            ),
            report.reportHtmlPath,
          ].join('\n'),
    );
    return report.exitCode;
  } catch {
    const error =
      'Could not audit the page. Check the URL, redirects, sign-in state, Chromium, output directory, and audit options.';
    if (json) io.stdout(JSON.stringify({ exitCode: 2, error }));
    else io.stderr(error);
    return 2;
  }
}

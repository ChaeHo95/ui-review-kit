import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { MissingChromiumError, StorageStateError } from '@ui-review-kit/core';
import { auditErrorText, performAudit, type AuditProgress, type AuditReport } from '../audit.js';
import { CliUsageError } from '../cli-args/types.js';
import { CHECK_TOOL } from './annotations.js';
import { DEFAULT_OUT_DIR, type McpToolContext } from './context.js';
import { toMcpErrorResult, toMcpFailure } from './errors.js';
import { parseMcpViewports, validateMcpHeaders, validateMcpStorageState } from './inputs.js';
import { auditOutputSchema } from './output-schemas.js';
import { toMcpJsonResult } from './result.js';
import { auditUrlInputSchema } from './schemas.js';

// The CLI hints for these two steps name a flag. A tool call has an argument instead.
const toolMessages: Partial<Record<AuditProgress['step'], string>> = {
  header: 'Check headers. A name or a value holds a character that HTTP does not allow.',
  busy: 'Another audit is using this output directory or was interrupted.',
};
const invalidSteps: Array<AuditProgress['step']> = ['header', 'url', 'busy', 'state'];

function auditFailure(error: unknown, progress: AuditProgress) {
  if (
    error instanceof CliUsageError ||
    error instanceof StorageStateError ||
    error instanceof MissingChromiumError
  )
    return toMcpErrorResult(error, 'audit_url');
  const { step } = progress;
  const message = toolMessages[step] ?? auditErrorText(error, progress);
  if (step === 'navigation' || step === 'destination')
    return toMcpFailure({
      code: 'NAVIGATION_FAILED',
      message,
      hint: 'Open url in a browser with the same sign-in state. Pass the final address after redirects.',
    });
  if (invalidSteps.includes(step))
    return toMcpFailure({
      code: 'INVALID_ARGS',
      message,
      hint:
        step === 'busy'
          ? 'Wait for the other audit or choose a different out.'
          : 'Check the audit_url input schema and correct the reported argument.',
    });
  return toMcpFailure({
    code: 'RUNTIME_ERROR',
    message,
    hint: 'Check the reported cause and the out directory before you retry.',
  });
}

function auditNextSteps({ checks, reportHtmlPath }: AuditReport): string[] {
  const names = (match: (check: AuditReport['checks'][number]) => boolean) =>
    checks
      .filter(match)
      .map((check) => check.viewport.name)
      .join(', ');
  const warned = names((check) => check.warning !== undefined);
  const violated = names((check) => check.accessibility.violations.length > 0);
  const incomplete = names((check) => check.accessibility.incomplete.length > 0);
  return [
    ...(warned ? [`Read warning and the screenshot before you rely on: ${warned}.`] : []),
    ...(violated
      ? [`Fix accessibility.violations, then audit again in a new out: ${violated}.`]
      : []),
    ...(incomplete ? [`Review accessibility.incomplete in the browser: ${incomplete}.`] : []),
    'To see a screenshot, call get_visual_diff with kind "audit", this out, the viewport name and route set to the path and query of url. Treat design entries as prompts, not as failures.',
    `Report manualChecks as untested until a person completes them in ${reportHtmlPath}.`,
  ];
}

export function registerAuditUrl(server: McpServer, context: McpToolContext): void {
  const { cwd, reserveOutput } = context;

  server.registerTool(
    'audit_url',
    {
      title: 'Audit accessibility and design',
      description:
        'Run the axe accessibility rules and design observations on one running page. Writes audit.html, audit.json and a PNG per viewport, and returns base64-free JSON findings. Read nextSteps first. An automated pass does not establish WCAG conformance.',
      annotations: CHECK_TOOL,
      inputSchema: auditUrlInputSchema,
      outputSchema: auditOutputSchema,
    },
    async (args) => {
      let release: (() => void) | undefined;
      const progress: AuditProgress = { step: 'url' };
      try {
        const viewports = parseMcpViewports(args.viewports);
        const storageState = validateMcpStorageState(args.storageState, cwd);
        const headers = validateMcpHeaders(args.headers);
        const outDir = path.resolve(cwd, args.out ?? DEFAULT_OUT_DIR);
        release = reserveOutput(outDir);
        const { report } = await performAudit(
          {
            url: args.url,
            outDir,
            failOnAccessibility: args.failOn === 'accessibility',
            ...(viewports !== undefined ? { viewports } : {}),
            ...(storageState !== undefined ? { storageState } : {}),
            ...(headers !== undefined ? { headers } : {}),
            ...(args.colorScheme ? { colorScheme: args.colorScheme } : {}),
          },
          progress,
        );
        const { exitCode, ...rest } = report;
        const payload = {
          ok: exitCode === 0,
          exitCode,
          out: outDir,
          nextSteps: auditNextSteps(report),
          ...rest,
        };
        return toMcpJsonResult(payload);
      } catch (error) {
        return auditFailure(error, progress);
      } finally {
        release?.();
      }
    },
  );
}

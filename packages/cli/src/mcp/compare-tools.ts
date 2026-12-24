import { CHECK_TOOL, COMMAND_CHECK_TOOL } from './annotations.js';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { DEFAULT_CONCURRENCY, DEFAULT_TIMEOUT_MS, validateTargetUrl } from '@ui-review-kit/core';
import { CliUsageError } from '../cli-args/types.js';
import type { FailOnMode } from '../config.js';
import {
  addCaptureWarnings,
  DEFAULT_READY_PATH,
  DEFAULT_READY_TIMEOUT_MS,
} from '../git-worktree.js';
import { buildAgentJsonSummary } from '../json-output.js';
import { loadViewerTemplate, renderReportHtml } from '../render-html.js';
import { writeReportImages } from '../write-images.js';
import { DEFAULT_OUT_DIR, type McpToolContext } from './context.js';
import { toMcpErrorResult } from './errors.js';
import {
  parseMcpPath,
  parseMcpRoutes,
  parseMcpViewports,
  validateMcpHeaders,
  validateMcpMask,
  validateMcpStorageState,
} from './inputs.js';
import { compareOutputSchema } from './output-schemas.js';
import { toMcpJsonResult } from './result.js';
import { compareGitRefInputSchema, compareUrlsInputSchema } from './schemas.js';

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

export function registerCompareUrls(server: McpServer, context: McpToolContext): void {
  const { cwd, deps, executeReview, reserveOutput } = context;

  server.registerTool(
    'compare_urls',
    {
      title: 'Compare base and head URLs',
      description:
        'Compare a base URL against a head URL in Playwright for visual, layout, console, hydration, and network regressions. Writes report.html, report.json, and PNG diffs, and returns base64-free JSON evidence. Read nextSteps first, then visual.summary on each check: it says in plain words what differs and where.',
      annotations: CHECK_TOOL,
      inputSchema: compareUrlsInputSchema,
      outputSchema: compareOutputSchema,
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

        return toMcpJsonResult(responsePayload);
      } catch (error) {
        return toMcpErrorResult(error, 'compare_urls');
      } finally {
        release?.();
      }
    },
  );
}

export function registerCompareGitRef(server: McpServer, context: McpToolContext): void {
  const { cwd, deps, executeReview, executeWorktreeServers, reserveOutput } = context;

  server.registerTool(
    'compare_git_ref',
    {
      title: 'Compare git ref against working tree',
      description:
        'Automatically check out a base git ref in a temporary git worktree, start local base and head servers using serveCmd, compare visual/layout/console/network changes, write report.html/report.json/PNGs, and clean up servers and worktree. Read nextSteps first, then visual.summary on each check.',
      annotations: COMMAND_CHECK_TOOL,
      inputSchema: compareGitRefInputSchema,
      outputSchema: compareOutputSchema,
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
        const readyPath = parseMcpPath(args.readyPath ?? DEFAULT_READY_PATH, 'readyPath');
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
          async ({ baseUrl, headUrl, warnings }) => {
            const review = await executeReview({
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
            });
            return addCaptureWarnings(review, warnings);
          },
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

        return toMcpJsonResult(responsePayload);
      } catch (error) {
        return toMcpErrorResult(error, 'compare_git_ref');
      } finally {
        release?.();
      }
    },
  );
}

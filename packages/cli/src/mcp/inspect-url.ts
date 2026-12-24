import { CHECK_TOOL } from './annotations.js';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { DEFAULT_CONCURRENCY, DEFAULT_TIMEOUT_MS, validateTargetUrl } from '@ui-review-kit/core';
import { CliUsageError } from '../cli-args/types.js';
import { buildInspectJsonSummary } from '../json-output.js';
import { writeInspectImages } from '../write-images.js';
import { DEFAULT_OUT_DIR, type McpToolContext } from './context.js';
import { toMcpErrorResult } from './errors.js';
import {
  parseMcpRoutes,
  parseMcpViewports,
  validateMcpHeaders,
  validateMcpMask,
  validateMcpStorageState,
} from './inputs.js';
import { inspectOutputSchema } from './output-schemas.js';
import { toMcpJsonResult } from './result.js';
import { inspectUrlInputSchema } from './schemas.js';

export function registerInspectUrl(server: McpServer, context: McpToolContext): void {
  const { cwd, executeInspect, reserveOutput } = context;

  server.registerTool(
    'inspect_url',
    {
      title: 'Inspect single URL',
      description:
        'Quickly inspect a single running URL for horizontal overflow, broken images, console/hydration errors, and HTTP >= 400 network failures. Returns base64-free JSON evidence and saved PNG paths. Read nextSteps first.',
      annotations: CHECK_TOOL,
      inputSchema: inspectUrlInputSchema,
      outputSchema: inspectOutputSchema,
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
        release = reserveOutput(outDir, []);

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

        return toMcpJsonResult(responsePayload);
      } catch (error) {
        return toMcpErrorResult(error, 'inspect_url');
      } finally {
        release?.();
      }
    },
  );
}

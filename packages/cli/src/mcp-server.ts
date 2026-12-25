import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { runInspect, runReview } from '@ui-review-kit/core';
import { CliUsageError } from './cli-args/types.js';
import { withGitWorktreeServers } from './git-worktree.js';
import { registerAuditUrl } from './mcp/audit-url.js';
import { registerCompareHistory } from './mcp/compare-history.js';
import { registerCompareGitRef, registerCompareUrls } from './mcp/compare-tools.js';
import type { McpServerDeps } from './mcp/context.js';
import { registerInspectUrl } from './mcp/inspect-url.js';
import { registerRunScenario } from './mcp/run-scenario.js';
import { registerGetVisualDiff } from './mcp/visual-diff.js';
import { assertOutputFolder, assertOutputs } from './output-folder.js';

export type { McpServerDeps } from './mcp/context.js';
export { resolveVisualDiffImagePath } from './mcp/image-path.js';

export function createMcpServer(deps: McpServerDeps = {}): McpServer {
  const cwd = deps.cwd ?? process.cwd();
  const version = deps.version ?? '0.12.2';
  const executeInspect = deps.runInspectFn ?? runInspect;
  const executeReview = deps.runReviewFn ?? runReview;
  const executeWorktreeServers = deps.withGitWorktreeServersFn ?? withGitWorktreeServers;

  const activeOutputs = new Set<string>();
  function reserveOutput(dir: string, files?: readonly string[]) {
    if (activeOutputs.has(dir))
      throw new CliUsageError(
        'A check is already writing to this directory. Wait or choose a different out.',
      );
    if (files) assertOutputs(dir, files);
    else assertOutputFolder(dir);
    activeOutputs.add(dir);
    return () => activeOutputs.delete(dir);
  }
  const server = new McpServer(
    { name: 'ui-review-kit', version },
    {
      instructions: [
        'Use inspect_url for one server, compare_urls for two, or compare_git_ref for a trusted checkout and approved server commands.',
        'Use audit_url for accessibility and design, and run_scenario for an approved plan of roles and steps on test accounts.',
        'Use compare_history with saved report.json files to see what changed between runs.',
        'Choose a fresh absolute out directory per run. Read nextSteps and check captureWarnings before editing.',
        'Exit code 1 means the policy failed. Keep the evidence. For tool errors read code, message and hint.',
        'Call get_visual_diff with the returned out, route and viewport. Use kind inspect for inspections or overlay for comparisons.',
        'Share the screenshotPath or reportHtmlPath with the reviewer. Rerun the same check in a new directory after a fix.',
      ].join(' '),
    },
  );
  const context = {
    cwd,
    deps,
    executeInspect,
    executeReview,
    executeWorktreeServers,
    reserveOutput,
  };
  registerInspectUrl(server, context);
  registerCompareUrls(server, context);
  registerCompareGitRef(server, context);
  registerGetVisualDiff(server, context);
  registerAuditUrl(server, context);
  registerRunScenario(server, context);
  registerCompareHistory(server, context);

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

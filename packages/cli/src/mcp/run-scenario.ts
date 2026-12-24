import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { runCli } from '../index.js';
import { executeScenario, type ScenarioResult } from '../scenario.js';
import { INTERACTION_CHECK_TOOL } from './annotations.js';
import { DEFAULT_OUT_DIR, type McpToolContext } from './context.js';
import { toMcpErrorResult, toMcpFailure } from './errors.js';
import { scenarioOutputSchema } from './output-schemas.js';
import { toMcpJsonResult } from './result.js';
import { runScenarioInputSchema } from './schemas.js';

function scenarioNextSteps(results: ScenarioResult[]): string[] {
  const roles = (match: (result: ScenarioResult) => boolean) =>
    results
      .filter(match)
      .map((result) => result.role)
      .join(', ');
  const failed = roles((result) => result.exitCode === 2);
  const status = roles((result) => result.statusMismatches !== undefined);
  const changed = roles((result) => result.exitCode === 1 && !result.statusMismatches);
  return [
    ...(failed
      ? [`Not verified: ${failed}. Read error and failure.hint, then skip older reports in out.`]
      : []),
    ...(status ? [`Unexpected HTTP status: ${status}. Read statusMismatches first.`] : []),
    ...(changed ? [`Changes to review: ${changed}. Read review.nextSteps of each role.`] : []),
    'Read captureWarnings and confirm the expected screen of each role. Call get_visual_diff with the out of that role.',
  ];
}

export function registerRunScenario(server: McpServer, context: McpToolContext): void {
  const { cwd, deps, reserveOutput } = context;

  server.registerTool(
    'run_scenario',
    {
      title: 'Compare roles after ordered steps',
      description:
        'Run a saved scenario plan: for each role, load its sign-in state, click and type through the steps on a base and a head build, then compare the screens. The steps can change data in the target app, so use test accounts. Returns one base64-free result per role. Read nextSteps first.',
      annotations: INTERACTION_CHECK_TOOL,
      inputSchema: runScenarioInputSchema,
      outputSchema: scenarioOutputSchema,
    },
    async (args) => {
      let release: (() => void) | undefined;
      try {
        const outDir = path.resolve(cwd, args.out ?? DEFAULT_OUT_DIR);
        release = reserveOutput(outDir);
        const outcome = await executeScenario(
          {
            planPath: path.resolve(cwd, args.plan),
            outDir,
            ...(args.colorScheme ? { colorScheme: args.colorScheme } : {}),
          },
          {
            stdout: () => {},
            stderr: () => {},
            env: { cwd },
            ...(deps.templatePath !== undefined ? { templatePath: deps.templatePath } : {}),
            ...(deps.runReviewFn !== undefined ? { runReviewFn: deps.runReviewFn } : {}),
          },
          runCli,
        );
        if (!outcome.ok)
          return toMcpFailure({
            code: 'INVALID_ARGS',
            message: outcome.failure.message,
            hint: outcome.failure.hint,
          });
        const payload = {
          ok: outcome.exitCode === 0,
          exitCode: outcome.exitCode,
          out: outDir,
          nextSteps: [
            ...scenarioNextSteps(outcome.results),
            outcome.indexHtmlPath
              ? 'Give the reviewer indexHtmlPath. It links the report of each role.'
              : (outcome.indexWarning ?? ''),
          ].filter(Boolean),
          ...(outcome.indexHtmlPath ? { indexHtmlPath: outcome.indexHtmlPath } : {}),
          ...(outcome.indexWarning ? { indexWarning: outcome.indexWarning } : {}),
          results: outcome.results.map((result) => ({
            ...result,
            out: path.join(outDir, result.role),
          })),
        };
        return toMcpJsonResult(payload);
      } catch (error) {
        return toMcpErrorResult(error, 'run_scenario');
      } finally {
        release?.();
      }
    },
  );
}

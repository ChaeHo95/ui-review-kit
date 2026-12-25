import { validateHeaderValue } from 'node:http';
import path from 'node:path';
import {
  MissingChromiumError,
  runReview,
  ScenarioStepError,
  StorageStateError,
} from '@ui-review-kit/core';
import { storageStateAdvice } from './audit.js';
import { ConfigError, readConfigColorScheme } from './config.js';
import type { CliIo, runCli } from './index.js';
import { assertOutputs, REPORT_FILES } from './output-folder.js';
import { CliUsageError, parseColorScheme } from './parse-args.js';
import { writeScenarioIndex } from './render-scenario-index.js';
import { loadScenarioPlan, type ScenarioPlan, type ScenarioPlanFailure } from './scenario-plan.js';

type ScenarioStep = ScenarioPlan['roles'][number]['steps'][number];
type StatusMismatch = {
  route: string;
  viewport: string;
  side: 'base' | 'head';
  expected: number;
  actual: number | null;
};

// Reads the flag pairs after `scenario FILE`. Each flag may appear once.
function readFlags(argv: string[]): Map<string, string> | undefined {
  const flags = new Map<string, string>();
  for (let index = 2; index < argv.length; index += 2) {
    const name = argv[index];
    const value = argv[index + 1];
    if ((name !== '--out' && name !== '--color-scheme') || flags.has(name) || value === undefined)
      return undefined;
    flags.set(name, value);
  }
  return flags;
}

export type ScenarioResult = {
  role: string;
  exitCode: 0 | 1 | 2;
  failure?: ScenarioStepError['failure'] & { hint: string };
  statusMismatches?: StatusMismatch[];
  error?: string;
  review?: unknown;
};

export type ScenarioOutcome =
  | {
      ok: true;
      exitCode: 0 | 1 | 2;
      results: ScenarioResult[];
      indexHtmlPath?: string;
      indexWarning?: string;
    }
  | { ok: false; failure: ScenarioPlanFailure };

// Reads the header values of a role. An error names the variable and never its value.
function resolveHeaders(
  headerEnv: Record<string, string>,
  variables: Record<string, string | undefined>,
): { headers: Record<string, string> } | { error: string } {
  const headers: Record<string, string> = {};
  for (const [name, variable] of Object.entries(headerEnv)) {
    const value = variables[variable];
    if (!value?.trim())
      return { error: `The environment variable ${variable} in headerEnv is not set or is empty.` };
    try {
      validateHeaderValue(name, value);
    } catch {
      return {
        error: `The environment variable ${variable} in headerEnv holds a character that HTTP headers do not allow.`,
      };
    }
    headers[name] = value;
  }
  return { headers };
}

/** Runs a plan for the CLI and for `run_scenario`. Both paths are absolute. */
export async function executeScenario(
  options: { planPath: string; outDir: string; colorScheme?: 'light' | 'dark' },
  io: CliIo,
  execute: typeof runCli,
): Promise<ScenarioOutcome> {
  const { planPath: file, outDir, colorScheme } = options;
  const loaded = loadScenarioPlan(file);
  if (!loaded.ok) return loaded;
  const { plan } = loaded;
  // One unusable folder would otherwise stop the plan after other roles ran.
  for (const role of plan.roles) assertOutputs(path.join(outDir, role.name), REPORT_FILES);
  const results: ScenarioResult[] = [];
  let exitCode: 0 | 1 | 2 = 0;
  for (const role of plan.roles) {
    const out = path.join(outDir, role.name);
    const resolved = resolveHeaders(role.headerEnv ?? {}, io.env?.variables ?? process.env);
    if ('error' in resolved) {
      results.push({ role: role.name, exitCode: 2, error: resolved.error });
      exitCode = 2;
      continue;
    }
    let message = '';
    let roleError = 'Check the state file, target page and ordered steps.';
    let failure: ScenarioStepError['failure'] | undefined;
    let reviewed = false;
    const statusMismatches: StatusMismatch[] = [];
    const reviewCode = await execute(
      [
        '--no-config',
        '--base',
        plan.base,
        '--head',
        plan.head,
        '--routes',
        plan.routes.join(','),
        '--viewports',
        plan.viewports.join(','),
        // Steps can change data that another check of the same account reads.
        '--concurrency',
        '1',
        '--fail-on',
        'visual',
        '--no-open',
        '--out',
        out,
        '--json',
        ...(colorScheme ? ['--color-scheme', colorScheme] : []),
        ...(role.storageState
          ? ['--storage-state', path.resolve(path.dirname(file), role.storageState)]
          : []),
      ],
      {
        ...io,
        stdout: (value) => {
          message = value;
        },
        stderr: () => {},
        runReviewFn: async (options) => {
          try {
            const report = await (io.runReviewFn ?? runReview)({
              ...options,
              steps: role.steps,
              ...(role.headerEnv ? { headers: resolved.headers } : {}),
              ...(role.expectedStatus !== undefined ? { expectedStatus: role.expectedStatus } : {}),
            });
            for (const { route, viewport, documentStatus } of report.results) {
              if (!documentStatus) continue;
              const { expected } = documentStatus;
              for (const side of ['base', 'head'] as const) {
                const actual = documentStatus[side];
                if (actual !== expected)
                  statusMismatches.push({ route, viewport, side, expected, actual });
              }
            }
            // The screen is confirmed when a visible step follows the last step that acts.
            const isState = (item: ScenarioStep) =>
              item.action === 'visible' || item.action === 'hidden';
            let lastAction = role.steps.length - 1;
            while (lastAction >= 0 && isState(role.steps[lastAction] as ScenarioStep))
              lastAction -= 1;
            if (!role.steps.slice(lastAction + 1).some((item) => item.action === 'visible')) {
              for (const result of report.results) {
                result.captureWarnings = [
                  ...(result.captureWarnings ?? []),
                  'This scenario has no final visible step. Check both screenshots and add a visible step for an element specific to the expected role and screen.',
                ];
              }
            }
            reviewed = true;
            return report;
          } catch (error) {
            if (error instanceof ScenarioStepError) failure = error.failure;
            if (error instanceof MissingChromiumError) roleError = error.message;
            if (error instanceof StorageStateError) roleError = storageStateAdvice(error);
            throw error;
          }
        },
      },
    );
    // An unexpected status fails the role even when both builds look the same.
    const code = reviewCode === 0 && statusMismatches.length > 0 ? 1 : reviewCode;
    // After the review only the files are left to write, so the error is about them.
    if (code === 2 && reviewed) roleError = JSON.parse(message).error.message;
    results.push({
      role: role.name,
      ...(code === 2 && failure
        ? {
            failure: {
              ...failure,
              hint: {
                TIMEOUT: role.storageState
                  ? 'Confirm the test state still covers both builds. Check the expected screen and selector before you rerun this role. If an overlay covers the element, close it with an earlier step.'
                  : 'Check the expected screen and selector in a fresh browser context before you rerun this role. If an overlay covers the element, close it with an earlier step.',
                WRONG_ORIGIN: 'Check the sign-in redirect and renew the test state for this build.',
                STEP_FAILED:
                  'Check that the CSS selector is valid and matches one element, and that a press step names a real key.',
              }[failure.reason],
            },
          }
        : {}),
      exitCode: code,
      ...(code !== 2 && statusMismatches.length > 0 ? { statusMismatches } : {}),
      ...(code === 2
        ? { error: roleError }
        : {
            review: {
              ...JSON.parse(message),
              ...(statusMismatches.length > 0 ? { ok: false, exitCode: 1 } : {}),
            },
          }),
    });
    if (code === 2) exitCode = 2;
    else if (code === 1 && exitCode === 0) exitCode = 1;
  }
  return { ok: true, exitCode, results, ...writeScenarioIndex(results, outDir) };
}

export async function runScenario(
  argv: string[],
  io: CliIo,
  execute: typeof runCli,
): Promise<0 | 1 | 2> {
  const cwd = io.env?.cwd ?? process.cwd();
  const fail = (error: string) => {
    io.stdout(JSON.stringify({ exitCode: 2, error }));
    return 2 as const;
  };
  const flags = readFlags(argv);
  const outDir = flags?.get('--out');
  if (!argv[1] || !flags || !outDir?.trim())
    return fail('Use scenario FILE --out DIR, with --color-scheme light or dark if you need it.');
  let colorScheme: 'light' | 'dark' | undefined;
  try {
    const flag = flags.get('--color-scheme');
    colorScheme = flag === undefined ? readConfigColorScheme(cwd) : parseColorScheme(flag);
  } catch (error) {
    if (error instanceof CliUsageError) return fail(error.message);
    if (error instanceof ConfigError)
      return fail('Check "colorScheme" in ui-review-kit.config.json. Use "light" or "dark".');
    throw error;
  }
  let outcome: ScenarioOutcome;
  try {
    outcome = await executeScenario(
      {
        planPath: path.resolve(cwd, argv[1]),
        outDir: path.resolve(cwd, outDir),
        ...(colorScheme ? { colorScheme } : {}),
      },
      io,
      execute,
    );
  } catch (error) {
    if (error instanceof CliUsageError) return fail(error.message);
    throw error;
  }
  if (!outcome.ok) return fail(`${outcome.failure.message} ${outcome.failure.hint}`);
  const { ok: _ok, ...output } = outcome;
  io.stdout(JSON.stringify(output));
  return outcome.exitCode;
}

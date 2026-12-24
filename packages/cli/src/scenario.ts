import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  MissingChromiumError,
  parseViewportSpec,
  runReview,
  ScenarioStepError,
  StorageStateError,
} from '@ui-review-kit/core';
import { storageStateAdvice } from './audit.js';
import { ConfigError, readConfigColorScheme } from './config.js';
import type { CliIo, runCli } from './index.js';
import { CliUsageError, parseColorScheme } from './parse-args.js';

const url = z.url({ protocol: /^https?$/ }).refine((value) => {
  const u = new URL(value);
  return !u.username && !u.password;
});
const selector = z.string().trim().min(1).max(512);
// `visible` and `hidden` assert a state. The other steps act on the page before capture.
const step = z.discriminatedUnion('action', [
  z.strictObject({ action: z.enum(['click', 'visible', 'hidden', 'hover']), selector }),
  z.strictObject({ action: z.literal('fill'), selector, value: z.string().max(512) }),
  z.strictObject({
    action: z.literal('press'),
    // A key name such as Escape, Tab or Enter, with optional modifiers such as Shift+Tab.
    key: z.string().regex(/^(?:(?:Shift|Control|Alt|Meta)\+)*[A-Za-z0-9]{1,16}$/),
    selector: selector.optional(),
  }),
]);
const role = z.strictObject({
  name: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,47}$/)
    .refine((value) => !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(value)),
  storageState: z.string().trim().min(1).optional(),
  // The status after redirects, so a 3xx value can never match.
  expectedStatus: z
    .number()
    .int()
    .refine((value) => (value >= 200 && value < 300) || (value >= 400 && value < 600))
    .optional(),
  steps: z.array(step).max(20).default([]),
});
const route = z.string().regex(/^\/(?!\/)[^,\\\s]*$/);
const unique = (list: string[]) => new Set(list).size === list.length;
const viewportName = (value: string) => {
  try {
    return parseViewportSpec(value).name;
  } catch {
    return undefined;
  }
};
const scenarioFields = z.strictObject({
  base: url,
  head: url,
  route: route.optional(),
  routes: z.array(route).min(1).max(20).refine(unique).optional(),
  viewport: z.enum(['desktop', 'mobile']).optional(),
  // Two sizes with one name would share an image file, so the names must differ.
  viewports: z
    .array(z.string())
    .min(1)
    .max(10)
    .refine((list) => {
      const names = list.map(viewportName);
      return names.every((name) => name !== undefined) && unique(names as string[]);
    })
    .optional(),
  roles: z
    .array(role)
    .min(1)
    .max(20)
    .refine((list) => unique(list.map((r) => r.name))),
});
const scenario = scenarioFields
  .refine((plan) => !(plan.route && plan.routes) && !(plan.viewport && plan.viewports))
  .transform(({ route, routes, viewport, viewports, ...plan }) => ({
    ...plan,
    routes: routes ?? [route ?? '/'],
    viewports: viewports ?? [viewport ?? 'desktop'],
  }));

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

/**
 * Runs a plan for the CLI and for `run_scenario`. Both paths are absolute. Returns undefined when
 * the plan cannot be read or does not match the format.
 */
export async function executeScenario(
  options: { planPath: string; outDir: string; colorScheme?: 'light' | 'dark' },
  io: CliIo,
  execute: typeof runCli,
): Promise<{ exitCode: 0 | 1 | 2; results: ScenarioResult[] } | undefined> {
  const { planPath: file, outDir, colorScheme } = options;
  let plan;
  try {
    plan = scenario.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return undefined;
  }
  const results: ScenarioResult[] = [];
  let exitCode: 0 | 1 | 2 = 0;
  for (const role of plan.roles) {
    const out = path.join(outDir, role.name);
    let message = '';
    let roleError = 'Check the state file, target page and ordered steps.';
    let failure: ScenarioStepError['failure'] | undefined;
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
            const isState = (item: (typeof role.steps)[number]) =>
              item.action === 'visible' || item.action === 'hidden';
            let lastAction = role.steps.length - 1;
            while (
              lastAction >= 0 &&
              isState(role.steps[lastAction] as (typeof role.steps)[number])
            )
              lastAction -= 1;
            if (!role.steps.slice(lastAction + 1).some((item) => item.action === 'visible')) {
              for (const result of report.results) {
                result.captureWarnings = [
                  ...(result.captureWarnings ?? []),
                  'This scenario has no final visible step. Check both screenshots and add a visible step for an element specific to the expected role and screen.',
                ];
              }
            }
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
  return { exitCode, results };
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
  const invalid = () =>
    fail('Use scenario FILE --out DIR with a valid scenario and unique role names.');
  const flags = readFlags(argv);
  const outDir = flags?.get('--out');
  if (!argv[1] || !flags || !outDir?.trim()) return invalid();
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
  const outcome = await executeScenario(
    {
      planPath: path.resolve(cwd, argv[1]),
      outDir: path.resolve(cwd, outDir),
      ...(colorScheme ? { colorScheme } : {}),
    },
    io,
    execute,
  );
  if (!outcome) return invalid();
  io.stdout(JSON.stringify(outcome));
  return outcome.exitCode;
}

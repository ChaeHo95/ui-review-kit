import { z } from 'zod';

// Every object is loose. The SDK rejects a result that breaks the schema, and a client can keep a
// schema from an earlier version, so a new field must not turn a finished check into an error.
const exitCode = (max: 1 | 2) =>
  z
    .number()
    .int()
    .min(0)
    .max(max)
    .describe(
      max === 1
        ? '0 passed, 1 the policy failed.'
        : '0 passed, 1 the policy failed, 2 at least one role was not verified.',
    );
const nextSteps = z.array(z.string()).describe('What to do with this result, most urgent first.');
const run = {
  ok: z.boolean().describe('True when exitCode is 0.'),
  out: z.string().describe('Absolute output directory. Pass it to get_visual_diff.'),
  nextSteps,
};
const warnings = z.array(z.string()).optional();
const viewport = z.looseObject({ name: z.string(), width: z.number(), height: z.number() });

export const inspectOutputSchema = z.looseObject({
  ...run,
  exitCode: exitCode(1),
  status: z.enum(['pass', 'fail']),
  summary: z.looseObject({
    totalChecks: z.number(),
    layoutIssues: z.number(),
    consoleErrors: z.number(),
    networkErrors: z.number(),
  }),
  checks: z.array(
    z.looseObject({
      route: z.string(),
      viewport: z.string(),
      status: z.enum(['pass', 'fail']),
      screenshotPath: z.string(),
      captureWarnings: warnings,
    }),
  ),
});

const reviewSummary = z.looseObject({
  status: z.enum(['pass', 'warn', 'fail']),
  totalChecks: z.number(),
  visualChanges: z.number(),
  newConsoleErrors: z.number(),
  newLayoutIssues: z.number(),
  networkRegressions: z.number(),
});

export const compareOutputSchema = z.looseObject({
  ...run,
  exitCode: exitCode(1),
  status: z.enum(['pass', 'warn', 'fail']),
  baseRef: z.string().optional().describe('Set by compare_git_ref.'),
  summary: reviewSummary,
  reportHtmlPath: z.string(),
  reportJsonPath: z.string(),
  checks: z.array(
    z.looseObject({
      route: z.string(),
      viewport: z.string(),
      status: z.enum(['pass', 'warn', 'fail']),
      visual: z
        .looseObject({})
        .describe('Read summary first, then colorChanges, regions and images.'),
      captureWarnings: warnings,
    }),
  ),
});

const auditRule = z.looseObject({ id: z.string(), help: z.string() });
export const auditOutputSchema = z.looseObject({
  ...run,
  exitCode: exitCode(1),
  reportHtmlPath: z.string(),
  reportJsonPath: z.string(),
  checks: z.array(
    z.looseObject({
      viewport,
      screenshotPath: z.string(),
      warning: z.string().optional(),
      design: z.array(z.looseObject({})),
      accessibility: z.looseObject({
        violations: z.array(auditRule),
        incomplete: z.array(auditRule),
      }),
    }),
  ),
  manualChecks: z.array(z.string()).describe('Untested until a person completes them.'),
});

export const scenarioOutputSchema = z.looseObject({
  ...run,
  exitCode: exitCode(2),
  indexHtmlPath: z.string().optional().describe('Page that links the report of every role.'),
  indexWarning: z.string().optional(),
  results: z.array(
    z.looseObject({
      role: z.string(),
      exitCode: exitCode(2),
      out: z.string().describe('Output directory of this role for get_visual_diff.'),
      error: z.string().optional(),
      failure: z.looseObject({}).optional(),
      statusMismatches: z.array(z.looseObject({})).optional(),
      review: z.looseObject({}).optional(),
    }),
  ),
});

export const historyOutputSchema = z.looseObject({
  exitCode: z.literal(0),
  nextSteps,
  history: z.array(
    z.looseObject({
      createdAt: z.string(),
      summary: reviewSummary,
      delta: z
        .looseObject({
          added: z.number(),
          removed: z.number(),
          newVisualChanges: z.number(),
          clearedVisualChanges: z.number(),
          visualChanges: z.number(),
          consoleErrors: z.number(),
          layoutIssues: z.number(),
          networkRegressions: z.number(),
        })
        .nullable()
        .describe('Change since the previous report. Null for the first one.'),
    }),
  ),
});

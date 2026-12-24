import { readFileSync } from 'node:fs';
import { validateHeaderName } from 'node:http';
import { parseViewportSpec } from '@ui-review-kit/core';
import { z } from 'zod';

// The rule texts below reach the CLI and MCP output. They never repeat a value from the plan.
const URL_RULE = 'must be an http:// or https:// URL without a user name or password';
const url = z.url({ protocol: /^https?$/, error: URL_RULE }).refine(
  (value) => {
    // Zod also runs this rule on a value that is not a URL, and that value has its own issue.
    if (!URL.canParse(value)) return true;
    const u = new URL(value);
    return !u.username && !u.password;
  },
  { error: URL_RULE },
);
const selector = z.string().trim().min(1).max(512);
// `visible` and `hidden` assert a state. The other steps act on the page before capture.
const step = z.discriminatedUnion(
  'action',
  [
    z.strictObject({ action: z.enum(['click', 'visible', 'hidden', 'hover']), selector }),
    z.strictObject({ action: z.literal('fill'), selector, value: z.string().max(512) }),
    z.strictObject({
      action: z.literal('press'),
      // A key name such as Escape, Tab or Enter, with optional modifiers such as Shift+Tab.
      key: z.string().regex(/^(?:(?:Shift|Control|Alt|Meta)\+)*[A-Za-z0-9]{1,16}$/, {
        error: 'must be a key name such as Escape or Shift+Tab',
      }),
      selector: selector.optional(),
    }),
  ],
  { error: 'must be visible, hidden, click, hover, fill or press' },
);
const isHeaderName = (name: string) => {
  try {
    validateHeaderName(name);
    return true;
  } catch {
    return false;
  }
};
// Maps a header to the variable that holds its value, so the plan never contains the value.
const headerEnv = z
  .record(z.string(), z.string())
  .refine(
    (map) =>
      Object.entries(map).every(
        ([name, variable]) => isHeaderName(name) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(variable),
      ),
    { error: 'must map HTTP header names to names of environment variables' },
  )
  .refine(
    (map) => new Set(Object.keys(map).map((k) => k.toLowerCase())).size === Object.keys(map).length,
    {
      error: 'must have unique header names',
    },
  );
const ROLE_NAME_RULE =
  'must be a lowercase name of up to 48 letters, digits, "-" or "_" that starts with a letter';
const role = z.strictObject({
  name: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,47}$/, { error: ROLE_NAME_RULE })
    .refine((value) => !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(value), {
      error: 'is a reserved file name on Windows',
    }),
  storageState: z.string().trim().min(1).optional(),
  headerEnv: headerEnv.optional(),
  // The status after redirects, so a 3xx value can never match.
  expectedStatus: z
    .number()
    .int()
    .refine((value) => (value >= 200 && value < 300) || (value >= 400 && value < 600), {
      error: 'must be from 200 to 299 or 400 to 599',
    })
    .optional(),
  steps: z.array(step).max(20).default([]),
});
const route = z.string().regex(/^\/(?!\/)[^,\\\s]*$/, {
  error: 'must start with one "/" and contain no comma, space or backslash',
});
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
  routes: z
    .array(route)
    .min(1)
    .max(20)
    .refine(unique, { error: 'must contain unique routes' })
    .optional(),
  viewport: z.enum(['desktop', 'mobile']).optional(),
  // Two sizes with one name would share an image file, so the names must differ.
  viewports: z
    .array(z.string())
    .min(1)
    .max(10)
    .refine(
      (list) => {
        const names = list.map(viewportName);
        return names.every((name) => name !== undefined) && unique(names as string[]);
      },
      { error: 'must contain desktop, mobile, WxH or name:WxH values with unique names' },
    )
    .optional(),
  roles: z
    .array(role)
    .min(1)
    .max(20)
    .refine((list) => unique(list.map((r) => r.name)), { error: 'must have unique names' }),
});
const scenario = scenarioFields
  .refine((plan) => !(plan.route && plan.routes), { error: 'use route or routes, not both' })
  .refine((plan) => !(plan.viewport && plan.viewports), {
    error: 'use viewport or viewports, not both',
  })
  .transform(({ route, routes, viewport, viewports, ...plan }) => ({
    ...plan,
    routes: routes ?? [route ?? '/'],
    viewports: viewports ?? [viewport ?? 'desktop'],
  }));

export type ScenarioPlan = z.infer<typeof scenario>;
export type ScenarioPlanFailure = {
  reason: 'read' | 'syntax' | 'schema';
  message: string;
  hint: string;
};

const MAX_PROBLEMS = 3;
const stepFields = new Set(['action', 'selector', 'value', 'key']);
const FORMAT_HINT = 'The plan format is in docs/auth.md.';

// Turns ['roles', 1, 'name'] into roles[1].name. A header name comes from the plan, so the path
// stops at headerEnv. Every other string is a key of the schema.
function fieldPath(segments: PropertyKey[]): string {
  const headerAt = segments.indexOf('headerEnv');
  const text = (headerAt < 0 ? segments : segments.slice(0, headerAt + 1))
    .map((part) => (typeof part === 'number' ? `[${part}]` : `.${String(part)}`))
    .join('')
    .replace(/^\./, '');
  return text || 'plan';
}

function allowedFields(segments: PropertyKey[]): string {
  if (segments.length === 0) return Object.keys(scenarioFields.shape).join(', ');
  if (segments.includes('steps')) return `${[...stepFields].join(', ')}, by action`;
  return Object.keys(role.shape).join(', ');
}

function describeIssue(issue: z.core.$ZodIssue): string {
  // The name of an unknown field is text from the plan, so list the known names.
  const rule =
    issue.code === 'unrecognized_keys'
      ? `has an unknown field. Allowed fields: ${allowedFields(issue.path)}`
      : issue.message;
  return `${fieldPath(issue.path)}: ${rule}`;
}

/** Reads a plan. A failure says what to fix and holds no path, value or text from the file. */
export function loadScenarioPlan(
  file: string,
): { ok: true; plan: ScenarioPlan } | { ok: false; failure: ScenarioPlanFailure } {
  const fail = (reason: ScenarioPlanFailure['reason'], message: string, hint: string) => ({
    ok: false as const,
    failure: { reason, message, hint },
  });

  let source: string;
  try {
    source = readFileSync(file, 'utf8');
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : 'unknown error';
    return code === 'ENOENT'
      ? fail(
          'read',
          'The scenario plan file does not exist.',
          'Check the plan path. A relative path starts at the working directory.',
        )
      : fail(
          'read',
          `The scenario plan file cannot be read (${code}).`,
          'Check that the plan path is a JSON file and that this user can read it.',
        );
  }

  let json: unknown;
  try {
    json = JSON.parse(source);
  } catch (error) {
    // The parser message can quote the file, so keep only the position at its end.
    const position = /\(line (\d+) column (\d+)\)$/.exec(
      error instanceof Error ? error.message : '',
    );
    return fail(
      'syntax',
      `The scenario plan is not valid JSON${position ? ` at line ${position[1]}, column ${position[2]}` : ''}.`,
      'Fix the plan in an editor with JSON support. Comments and trailing commas are not allowed.',
    );
  }

  const parsed = scenario.safeParse(json);
  if (parsed.success) return { ok: true, plan: parsed.data };
  const { issues } = parsed.error;
  const listed = issues.slice(0, MAX_PROBLEMS).map(describeIssue).join('; ');
  const more = issues.length - MAX_PROBLEMS;
  return fail(
    'schema',
    `The scenario plan does not match the format. ${listed}${more > 0 ? `; and ${more} more` : ''}.`,
    `Correct the listed plan fields. ${FORMAT_HINT}`,
  );
}

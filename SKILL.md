---
name: ui-review-kit
description: Check frontend changes in Chromium with the ui-review-kit MCP tools or JSON CLI. Review design tokens and shared components against source files and saved screenshots.
---

# Review a frontend change

Confirm that the tool ran and produced fresh evidence. If the client denies a tool call, report the missing approval and leave the result unverified.

Check the edited route first. Use the same URL, viewport and login state after each fix so you can compare the results.

For role-specific interactions, use the [scenario command](https://github.com/chaeho95/ui-review-kit/blob/main/docs/auth.md#compare-roles-and-interactions) with an approved test plan. Check each role's result before you open the report.

For [report history](https://github.com/chaeho95/ui-review-kit/blob/main/docs/reports.md#compare-report-history), run `pnpm exec urk history old/report.json new/report.json` with version 0.6.0 or later. Check coverage changes before you interpret the totals.

For a [shared report](https://github.com/chaeho95/ui-review-kit/blob/main/docs/agents.md#share-a-read-only-report), call `get_review_summary` first. Request one image by index with `get_visual_diff`. Use the local CLI or stdio server for a new run.

## Review accessibility and design

Check that the CLI help lists `audit`. Run `pnpm exec urk audit http://localhost:3000 --out review --json` for each approved page state. Give each concurrent audit a separate `--out` directory. On exit 2, follow the `error` hint and skip previously saved files. Check each viewport for a `warning` about pending content or an image that failed to load. Read `checks`, inspect each screenshot and separate confirmed violations from incomplete rules and design observations. Follow the [manual review steps](https://github.com/chaeho95/ui-review-kit/blob/main/docs/audit.md) and report any untested states. Never infer conformance or assign a design score from automated results.

## Choose a check

| Available inputs     | MCP tool          | Required input                                                                          |
| -------------------- | ----------------- | --------------------------------------------------------------------------------------- |
| One server           | `inspect_url`     | `url`                                                                                   |
| Two servers          | `compare_urls`    | `baseUrl` and `headUrl`                                                                 |
| A local Git checkout | `compare_git_ref` | `serveCmd` with `{port}` or `PORT`. Set `baseRef` if the reference differs from `main`. |

Pass `routes` and `viewports` as arrays. Pass `mask` with CSS selectors for content that changes on every load, such as a clock or an animated image. The comparison tools accept `visualMinRegionPixels`; leave it at the default of 100 unless small intended changes flood the result. Set `scrollPage: true` when content appears only after the page scrolls. Set `colorScheme: "dark"` to capture the dark theme of a page that follows `prefers-color-scheme`, and use a new `out` directory for each scheme. Give each concurrent run a separate `out` directory. Pass options directly to MCP tools. The CLI reads `ui-review-kit.config.json` from its working directory.

For a single-server check, call `inspect_url` with these arguments.

```json
{
  "url": "http://127.0.0.1:3000",
  "routes": ["/pricing"],
  "viewports": ["mobile"],
  "out": ".ui-review-kit/pricing"
}
```

If the client has no MCP connection, run the corresponding command in a terminal. These examples assume Chromium is installed and the project uses pnpm. Check `pnpm exec urk --version` before you start. If the project has the matching CLI, use `pnpm exec urk` in place of `pnpm dlx ui-review-kit@0.7.19`. Otherwise, use the pinned commands below.

```bash
pnpm dlx ui-review-kit@0.7.19 inspect http://127.0.0.1:3000 \
  --routes /pricing --viewports mobile --out .ui-review-kit/pricing --json
```

For two servers, pass both URLs.

```bash
pnpm dlx ui-review-kit@0.7.19 \
  --base http://127.0.0.1:4173 --head http://127.0.0.1:4174 \
  --routes /pricing --no-open --json
```

For a Vite project with a `dev` script, compare the working tree with a local Git ref.

```bash
pnpm dlx ui-review-kit@0.7.19 \
  --base-ref main \
  --serve-cmd "pnpm dev --host 127.0.0.1 --port {port} --strictPort" \
  --routes /pricing --no-open --json
```

## Read the result

For comparisons and inspections, CLI stdout contains one JSON object in `--json` mode. MCP returns the check data in a text block. Both use file paths for screenshots.

| CLI exit | Interpretation                                                                        |
| -------- | ------------------------------------------------------------------------------------- |
| `0`      | The policy passed. Check `visual.changed` in comparisons if appearance matters.       |
| `1`      | The policy failed. Look up the affected route and viewport in `checks`.               |
| `2`      | The run failed. Read `error.code`, `error.message` and `error.hint` before you retry. |

On exit 2, `audit --json` and `history` return an `error` string. For `scenario`, read the plan error or each failed role's `results[].error` and optional `failure.hint`. If Chromium is missing, run the command in the error before you retry.

Keep the first report until the reviewer has checked it. Read `nextSteps` first if present. Check `ok` and `checks` even when the tool call succeeds. If a check has `captureWarnings`, confirm the expected screen and coverage before you change the app. Supply an absolute `out` for the check and reuse it for `get_visual_diff`. When a server returns `out`, pass that value to the image tool. Share the comparison file at `reportHtmlPath` or the inspection image at `screenshotPath` with the user. Keep each run in its own directory to preserve earlier evidence. A failed second capture leaves stability unknown. An unreadable JSON response skips the key comparison. A crawl warning means you may need to list child routes explicitly.

The next steps name the affected checks in order of urgency. Then read `visual.summary` on a check: one or two plain sentences say what differs, where the largest changed region is, and whether the page changed size or content only moved. The report viewer shows the same sentence to a person.

An MCP check can return `ok: false` with a completed report. When the tool returns `isError: true`, inspect its text block for the error details.

## Trace a regression

Read the fields on the affected check. Start with the evidence that explains the visible failure.

| Field                       | What to check                                                                                                                                                                                                                                                                                                                                   |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `layout.horizontalOverflow` | Compare `scrollWidth` and `innerWidth`. Inspect the elements in `offendingSelectors`.                                                                                                                                                                                                                                                           |
| `layout.brokenImages`       | Check the listed sources against the app's asset paths.                                                                                                                                                                                                                                                                                         |
| `console`                   | Read the source, level and message. Check for page exceptions and hydration mismatches.                                                                                                                                                                                                                                                         |
| `network.failed`            | In inspect mode, check fetch and XHR responses with status 400 or higher.                                                                                                                                                                                                                                                                       |
| `network.regressions`       | In compare mode, check the method, pathname and both statuses. Review `added`, `removed` and `responseKeysChanged` separately.                                                                                                                                                                                                                  |
| `visual`                    | Read `summary` first. `changeReasons` says why `changed` is true: `ratio` (over 0.1% of the pixels), `region` (one dense region of 100 pixels or more) or `size` (the page grew or shrank). Use `regions` for the changed rectangles, `baseDimensions` and `headDimensions` for a size change, and `verticalShift` for content that only moved. |
| `captureWarnings`           | The capture is incomplete or unstable. An inner scroll container means part of the page is unchecked. `Content changed between two captures` gives the rectangle of moving content: add a `mask` selector for it and run again.                                                                                                                 |

If a stdio image exceeds the frame limit, request a smaller listed region or open the local report. Use the saved PNG for an inspection. Keep the connection open.

To see a screenshot from the inspection above, call `get_visual_diff` with the same output directory.

```json
{
  "out": ".ui-review-kit/pricing",
  "route": "/pricing",
  "viewport": "mobile",
  "kind": "inspect"
}
```

For a comparison, use `kind` values `base`, `head`, `diff` or `overlay`. Start with `overlay`: it shows the changed pixels in pink, a blue box around each changed region and an amber wash over a size change, on a faded head screenshot. `diff` is a transparent mask. Use a numeric `region` only when the selected check has entries in `visual.regions`. Pass `"region": "size"` to crop to the area that only one screenshot covers after the page grew or shrank; the response lists that area under `sizeChange`. Request one image at a time. Use the latest check for that output directory and mode. Keep the image index with the PNGs. Give different viewport sizes distinct names. Use the viewport name from the check, such as `tablet` for `tablet:768x1024`. The CLI exposes `screenshotPath` for inspect and `visual.images` for comparisons.

## Recover from an execution error

For MCP, read `code`, `message` and `hint` in the first error text block. Use the tool fields `timeout`, `readyTimeout` and `baseSetupCmd` for page capture, server startup and base setup. Retry one route and viewport first. Use the CLI flags below for shell commands.

| Code                  | Next step                                                                                                                                                                                                                                                                                     |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BROWSER_MISSING`     | Run the versioned command in `hint` in the same environment as the CLI or MCP server.                                                                                                                                                                                                         |
| `NAVIGATION_FAILED`   | Check the URL and server response time. Adjust `--timeout` if the page needs more time.                                                                                                                                                                                                       |
| `SERVER_START_FAILED` | Read the server output. Check the Git ref, package directory, port and readiness path. Use `--base-setup-cmd` if the base package needs its own dependencies.                                                                                                                                 |
| `CONFIG_ERROR`        | Check JSON keys and types. Keep `baseRef` separate from `base` and `head`. Use `--no-config` to isolate CLI options.                                                                                                                                                                          |
| `INVALID_ARGS`        | Check the tool schema or run `pnpm dlx ui-review-kit@0.7.19 --help`.                                                                                                                                                                                                                          |
| `RUNTIME_ERROR`       | Read `error.hint` in CLI JSON or `hint` in the MCP error block. A message that starts with `Failed to capture` means the page loaded but a web font or script never finished: check the page, or raise `--timeout`. Otherwise check the reported cause and output directory before you retry. |

## Review sign-in and role-specific screens

Check for a hash route warning when a single-page app switches screens. Confirm the role with a visible element unique to the expected screen. After a scenario click, read `captureWarnings` for HTTP 401 or 403 on the new main document and check the destination. If a sign-in page returns HTTP 200 at the same URL, use a `visible` step for a role-specific element and inspect the screenshot.

End each role's plan with a `visible` step for its expected screen. Read `review.checks[].captureWarnings` even on exit 0. If the final check is missing or the CLI cannot confirm it after capture, mark coverage as unverified until you confirm both screenshots. Rerun with a specific landmark in a fresh output directory.

For failed scenarios, skip old reports and check each role for `failure.side`, `failure.step` and `failure.hint`. Confirm the role before you retry a click.

Build a route-by-role table from the product requirements, route guards and test fixtures. Include a guest, a permitted role and a restricted role when the project defines them. Record the expected destination and a visible landmark for each row. Mark expectations without a source as unverified.

1. Use only approved test fixtures. Keep credentials and saved state contents out of the conversation and reports. Use a separate output directory for every role and attempt. For a guest, omit `storageState` and headers in MCP. Use `--no-config` for a guest CLI run so the project config cannot supply a signed-in state.
2. Check each build with `inspect_url` first. Read `captureWarnings` and verify the landmark in the screenshot. A redirect, sign-in form or access denial may be correct for one role and a coverage gap for another. A sign-in form can return HTTP 200 at the requested URL.
3. Compare the same role on both builds with the same routes and viewports. A comparison accepts one state file for both builds. If the two environments require separate states, keep the inspections separate and mark the automated comparison unverified. Keep the original exit code.
4. Give the reviewer the role label, route, viewport, expected and observed screen, warnings, verdict and local evidence path. Use `get_visual_diff` with the matching output folder. If a required fixture is missing or has expired, report that row as unverified. Never substitute a different role.

## Check design tokens and shared components

Check whether the policy names the same import path as the code. The helper follows top-level `const` aliases of imported identifiers and direct namespace exports such as `const Save = UI.Button`. Check mutable aliases and wrappers manually. Read `components[].reexports` in the source report for named exports and, after version 0.7.19, for `export *` statements with one providing module. Check package aliases and path aliases manually. Follow re-exports to the implementation and verify the page state if a target stays hidden. Check the full JSX name. A reference to `Button.Icon` cannot establish use of `Button` as the rendered control. Treat a JSX ID as uncertain if a later spread or dynamic ID can replace it. A final literal ID can identify a source candidate. Verify that the component forwards it to the expected element.

Use this procedure when a change affects styling or introduces a control. Keep the source revision and running build in sync.

The npm package includes this guide and its helper from version 0.5.0. Follow the [installation instructions](https://github.com/chaeho95/ui-review-kit/blob/main/docs/agents.md#install-the-agent-guide) if either file is missing.

Collect evidence automatically before you draft the review. Run the bundled [source helper](scripts/design-evidence.mjs) from the target project's working directory. Resolve the script path relative to this guide. Use the same base commit as the review. For a branch review, use the merge base with the target branch. Omit the revision only for local edits against HEAD.

```bash
node .agents/skills/ui-review-kit/scripts/design-evidence.mjs "$(git merge-base origin/main HEAD)"
```

Use the helper only in a trusted checkout. It loads the project's installed TypeScript parser for JS and TS files. TypeScript 5, 6 and 7 work. With TypeScript 7, the helper starts the native compiler that the package installs. Without that binary, it lists those files under `unverified`. Check remaining uses after a token rename or deletion. The helper searches unchanged `.css` files and, after version 0.7.19, `.scss` and `.less` files. It reads CSS custom properties only, so follow Sass and Less variables and mixins yourself and search CSS-in-JS and inline styles for the old name. Verify missing definitions against the active theme and generated styles. It indexes CSS custom properties in Git files, including untracked files, and looks for static JSX imports and uses in changed files. It skips generated directories, symlinks and files over 1 MiB. If the helper or parser is unavailable, inspect the diff and search the project directly. Treat empty results, missing definitions and `unverified` entries as leads for follow-up.

If the project supplies a design policy, run the helper with `HEAD --policy policy.json` and check the returned source locations against visible IDs. Keep unresolved bindings separate from mismatches. See the [policy format](https://github.com/chaeho95/ui-review-kit/blob/main/docs/agents.md#check-a-design-policy).

After version 0.7.19, the helper reports the tokens on edited or removed lines and in blocks whose selector or at-rule changed. Other tokens in the same file stay out of the report. An edit to one declaration counts for every token on the same line, and an edited `@import` or `@layer` order statement counts for every token in the file. An edited declaration also counts for token declarations with the same selector and property in other rules and files. The helper does not weigh specificity or shorthand properties, so trace other overrides yourself. For an edited token definition, follow the reported aliases to their uses in other stylesheets. The list includes fallback candidates from other themes. Check the active color scheme on the target element. For `currentColor`, compare the inherited text color with the element's own color. Confirm which branch the browser used before you recommend a change.

Write a review table from `tokens` and `components` without asking the user to locate the files. Include one row per relevant token or control with its declaration or import, use sites, rendered evidence, verdict and recommended action. Group repeated uses. Verify every candidate against the project rules before you call it a violation. Distinguish a confirmed match, a confirmed deviation and an unverified candidate. Keep the raw inventory local.

1. Read the project's design guidelines and the changed files. Locate the theme definitions, token aliases, shared component exports and relevant examples. Use the project's own conventions to decide which values and controls require reuse.
2. Trace each changed color, spacing value, radius and text style from the rendered element to the winning CSS rule and its token definition. Follow aliases through theme overrides, utility classes and CSS variables. Check fallbacks and inline styles. Record a literal as a violation only if a project rule applies and a matching semantic token exists.
3. Follow imports through re-exports and wrappers to the shared implementation. Compare the local control with the supported variants, accessible name, focus behavior and states. Document a justified exception if the shared component cannot meet the requirement.
4. Run the affected route at desktop and mobile widths. Use the same data and state in both builds. Read capture warnings and open the relevant image with `get_visual_diff`. Use browser inspection for computed values and interactive states when available. Record which themes, states and widths you actually exercised.
5. Report each finding with the rule, source file and line, expected token or component, observed implementation, route, viewport and evidence path. Mark missing source, uncertain build identity and untested states as unverified. A screenshot alone cannot prove component reuse. A passing visual diff can hide a hard-coded value.

After a fix, check the source again and repeat the same comparison in a fresh directory. Confirm that a reuse-only change preserves appearance and behavior. Give the reviewer both report paths and any unresolved exceptions.

## Verify the fix

Repeat the original check in a fresh output directory. Compare the same route, viewport and policy before and after the fix. A passing policy can still have visual changes or capture warnings. Show those to the reviewer before you mark the issue resolved. Then run the affected routes at desktop and mobile widths. Add `--crawl` or `crawl: true` to follow same-origin links. Use `--no-crawl` to override a CLI config that enables link discovery.

Include the paths to both reports and the changed region when available. Report which routes and viewports passed, which issues remain and where the evidence lives. Keep credentials, storage state and private page content out of shared summaries.

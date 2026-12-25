---
name: ui-review-kit
description: Check frontend changes in Chromium with the ui-review-kit MCP tools or JSON CLI. Review design tokens and shared components against source files and saved screenshots.
---

# Review a frontend change

Confirm that the tool ran and produced fresh evidence. If the client denies a tool call, report the missing approval and leave the result unverified.

Follow this loop for every check.

1. Run one check on the edited route. Keep the same URL, viewport and login state for every later run.
2. Read `captureWarnings` and coverage warnings first. An incomplete capture outranks every other finding.
3. Read `nextSteps`, then `ok` and `checks`. Open an image with `get_visual_diff` only when you need to see it.
4. Fix the app.
5. Repeat the same check in a new output directory so the first evidence stays available.

This guide matches version 0.12.2. The [MCP guide](https://github.com/chaeho95/ui-review-kit/blob/main/docs/mcp.md) covers client setup, the tools and desktop clients. [Design tokens and components](https://github.com/chaeho95/ui-review-kit/blob/main/docs/design-evidence.md) has the rules of the source helper and the policy format, and [Troubleshooting](https://github.com/chaeho95/ui-review-kit/blob/main/docs/troubleshooting.md) lists the causes of a failed run. If the CLI or the browser does not start, run `pnpm exec urk doctor --json` and follow `checks[].fix`. When `doctor` reports a guide for another version, ask the user before you run `pnpm exec urk init --skill --force`, because it replaces local edits.

For [report history](https://github.com/chaeho95/ui-review-kit/blob/main/docs/reports.md#compare-report-history), run `pnpm exec urk history old/report.json new/report.json` or call `compare_history`, and check coverage changes before you interpret the totals. For a [shared report](https://github.com/chaeho95/ui-review-kit/blob/main/docs/mcp.md#share-a-read-only-report), call `get_review_summary` first, then request one image by index with `get_visual_diff`.

## Review accessibility and design

Run `pnpm exec urk audit http://localhost:3000 --out review --json` for each approved page state. Add `--color-scheme dark` to audit the dark theme. For a signed-in page, add `--storage-state FILE` or `--header "Name:Value"`. Give each concurrent audit or scheme a separate `--out` directory. On exit 2, follow the `error` hint and skip previously saved files. Check each viewport for a `warning` about pending content or an image that failed to load. Read `checks`, inspect each screenshot and separate confirmed violations from incomplete rules and design observations. Follow the [manual review steps](https://github.com/chaeho95/ui-review-kit/blob/main/docs/audit.md) and report any untested states. Never infer conformance or assign a design score from automated results.

With an MCP connection, call `audit_url` with `url`, `viewports`, `out` and the same sign-in inputs. See a capture with `get_visual_diff` and `kind: "audit"`, with `route` set to the path and query of `url`.

## Choose a check

| Available inputs                     | MCP tool          | Required input                                                                          |
| ------------------------------------ | ----------------- | --------------------------------------------------------------------------------------- |
| One server                           | `inspect_url`     | `url`                                                                                   |
| Two servers                          | `compare_urls`    | `baseUrl` and `headUrl`                                                                 |
| A local Git checkout                 | `compare_git_ref` | `serveCmd` with `{port}` or `PORT`. Set `baseRef` if the reference differs from `main`. |
| A saved run                          | `get_visual_diff` | The `out`, `route` and viewport name of that run                                        |
| One page to review for accessibility | `audit_url`       | `url`                                                                                   |
| A saved scenario plan                | `run_scenario`    | `plan` and `out`                                                                        |
| Two or more saved comparisons        | `compare_history` | `reports`, a list of `report.json` paths, oldest first                                  |

Pass `routes` and `viewports` as arrays. Pass `mask` with CSS selectors for content that changes on every load. Set `scrollPage: true` when content appears only after the page scrolls. Set `colorScheme: "dark"` to capture the dark theme of a page that follows `prefers-color-scheme`. Leave `visualMinRegionPixels` at its default of 100 unless small intended changes flood the result. The CLI flag is `--color-scheme dark` for a comparison, an inspection, an audit and a scenario. For a signed-in page, pass `storageState` (a file path) or `headers` (an object) to an MCP tool, or `--storage-state FILE` or `--header "Name:Value"` to the CLI. Give each run, scheme and concurrent call a separate `out` directory. Pass options directly to MCP tools. The CLI reads `ui-review-kit.config.json` from its working directory.

```json
{
  "url": "http://127.0.0.1:3000",
  "routes": ["/pricing"],
  "viewports": ["mobile"],
  "out": ".ui-review-kit/pricing"
}
```

Without an MCP connection, run the matching command in a terminal. If the project has the matching CLI, use `pnpm exec urk` in place of `pnpm dlx ui-review-kit@0.12.2`.

```bash
# One server
pnpm dlx ui-review-kit@0.12.2 inspect http://127.0.0.1:3000 \
  --routes /pricing --viewports mobile --out .ui-review-kit/pricing --json

# Two servers
pnpm dlx ui-review-kit@0.12.2 \
  --base http://127.0.0.1:4173 --head http://127.0.0.1:4174 \
  --routes /pricing --no-open --json

# The working tree against a local Git ref
pnpm dlx ui-review-kit@0.12.2 \
  --base-ref main \
  --serve-cmd "pnpm dev --host 127.0.0.1 --port {port} --strictPort" \
  --routes /pricing --no-open --json
```

## Read the result

In `--json` mode, CLI stdout contains one JSON object. MCP returns the check data in a text block and as `structuredContent`. Both use file paths for screenshots.

| CLI exit | Interpretation                                                                        |
| -------- | ------------------------------------------------------------------------------------- |
| `0`      | The policy passed. Check `visual.changed` in comparisons if appearance matters.       |
| `1`      | The policy failed. Look up the affected route and viewport in `checks`.               |
| `2`      | The run failed. Read `error.code`, `error.message` and `error.hint` before you retry. |

On exit 2, `audit --json` and `history` return an `error` string. For `scenario`, read the plan error or each failed role's `results[].error` and optional `failure.hint`.

An MCP check can return `ok: false` with a completed report. When the tool returns `isError: true`, read its text block for the error details. Check `ok` and `checks` even when the tool call succeeds.

If a check has `captureWarnings`, confirm the expected screen and coverage before you change the app. A failed repeat capture leaves stability unknown. An unreadable JSON response skips the key comparison. A crawl warning means you may need to list child routes explicitly. A warning about the storage state, HTTP 401 or 403 requests, a dismissed native dialog or a new tab means the screenshot may not show the intended state. Two identical sign-in screens pass a comparison, so look at the screenshot.

Then read `visual.summary` on a check: one or two plain sentences say what differs, where the largest changed region is, and whether the page changed size or content only moved. Share the comparison file at `reportHtmlPath` or the inspection image at `screenshotPath` with the user.

## Trace a regression

Read the fields on the affected check. Start with the evidence that explains the visible failure.

| Field                       | What to check                                                                                                         |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `layout.horizontalOverflow` | Read `details`, one sentence for each element in `offendingSelectors`. A dialog can overflow while both widths match. |
| `layout.brokenImages`       | Check the listed sources against the app's asset paths.                                                               |
| `console`                   | Read the source, level and message. Check for page exceptions and hydration mismatches.                               |
| `network.failed`            | In inspect mode, check fetch and XHR responses with status 400 or higher.                                             |
| `network.regressions`       | In compare mode, check the method, pathname and both statuses. Review `responseKeysChanged` separately.               |
| `visual`                    | Read `summary`, then `changeReasons`: `ratio`, `region` or `size`. Use `regions` and `verticalShift` for detail.      |
| `captureWarnings`           | The capture is incomplete or unstable. For content that changed between two captures, add a `mask` and rerun.         |

An entry in `visual.colorChanges` such as `#2563eb` to `#1d4ed8` names a recolored area. Search the styles for the `head` color to find the edit.

To see a screenshot, call `get_visual_diff` with the output directory, route and viewport name of the check. Supply an absolute `out` for the check and reuse it here.

```json
{
  "out": ".ui-review-kit/pricing",
  "route": "/pricing",
  "viewport": "mobile",
  "kind": "inspect"
}
```

For a comparison, use `kind` values `base`, `head`, `diff` or `overlay`. Start with `overlay`: it shows the changed pixels in pink and a blue box around each changed region on a faded head screenshot. Use a numeric `region` only when the check has entries in `visual.regions`. Pass `"region": "size"` to crop to the area that only one screenshot covers. Request one image at a time. Use the viewport name from the check, such as `tablet` for `tablet:768x1024`.

The stdio server limits each image response to 10 MiB. If an image exceeds the limit, request a smaller listed region or open the local report. For an inspection, open the saved PNG. Keep the connection open.

## Recover from an execution error

For MCP, read `code`, `message` and `hint` in the first error text block. Retry one route and viewport first. The tool fields `timeout`, `readyTimeout` and `baseSetupCmd` match the CLI flags below.

| Code                  | Next step                                                                                                            |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `BROWSER_MISSING`     | Run the versioned command in `hint` in the same environment as the CLI or MCP server.                                |
| `NAVIGATION_FAILED`   | Check the URL and server response time. Adjust `--timeout` if the page needs more time.                              |
| `SERVER_START_FAILED` | Read the server output. Check the Git ref, port and readiness path. Use `--base-setup-cmd` for base dependencies.    |
| `CONFIG_ERROR`        | Check JSON keys and types. Use `--no-config` to isolate CLI options.                                                 |
| `INVALID_ARGS`        | Check the tool schema or run `pnpm dlx ui-review-kit@0.12.2 --help`. For a storage state file, save the state again. |
| `RUNTIME_ERROR`       | Read the hint. `Failed to capture` means a web font or script never finished: check the page or raise `--timeout`.   |

## Review sign-in and role-specific screens

Use the [scenario command](https://github.com/chaeho95/ui-review-kit/blob/main/docs/scenarios.md) with an approved test plan for role-specific interactions. The [role review steps](https://github.com/chaeho95/ui-review-kit/blob/main/docs/agents.md#review-sign-in-and-role-specific-screens) describe the full procedure.

Run `pnpm exec urk scenario plan.json --out DIR`, or call the MCP tool `run_scenario` with `plan` and `out`. A plan has one `route` or a `routes` list, one `viewport` (`desktop` or `mobile`) or a `viewports` list, and up to 20 roles. Each role repeats its steps on every route and viewport. A role has a unique lowercase `name`, an optional `storageState` path relative to the plan, an optional `headerEnv` that maps a header to the name of the environment variable with its value, an optional `expectedStatus` such as 403 and up to 20 ordered `steps`:

```json
{
  "base": "http://127.0.0.1:4173",
  "head": "http://127.0.0.1:4174",
  "route": "/workspace",
  "viewport": "mobile",
  "roles": [
    { "name": "guest", "steps": [{ "action": "visible", "selector": "#sign-in" }] },
    {
      "name": "member",
      "storageState": "member.json",
      "steps": [
        { "action": "click", "selector": "#open-settings" },
        { "action": "visible", "selector": "dialog[open]" },
        { "action": "press", "key": "Escape" },
        { "action": "hidden", "selector": "dialog[open]" },
        { "action": "visible", "selector": "#workspace" },
        { "action": "hidden", "selector": "#admin-only" }
      ]
    }
  ]
}
```

Steps are `click`, `hover`, `fill` (with `value`), `press` (with `key`), `visible` and `hidden`. Use `hidden` for a control that a role must not see. To capture a dialog open, end the plan after the `visible` step for it. The command prints one JSON object. Read `results[].exitCode` for each role. Open `DIR/index.html` for an overview and `DIR/<role>/report.html` for one role.

Use only approved test fixtures. Keep credentials and saved state contents out of the conversation and reports. Use a separate output directory for every role and attempt. For a guest, omit `storageState` and headers in MCP and pass `--no-config` to the CLI.

Confirm the role with a visible element unique to the expected screen. A sign-in form can return HTTP 200 at the requested URL, so end each role's plan with a `visible` step and inspect the screenshot. Read `captureWarnings` even on exit 0, including HTTP 401 or 403 after a click and hash route warnings. On exit 1, read `results[].statusMismatches` first: the page returned another HTTP status than the plan expected. For a failed scenario, read `failure.route`, `failure.viewport`, `failure.side`, `failure.step`, `failure.reason` and `failure.hint`. `TIMEOUT` means the element never reached the state: check the sign-in state, the selector and any overlay that covers it. `STEP_FAILED` means an invalid selector or key name. `WRONG_ORIGIN` means the page left the app, usually for a sign-in page. If a fixture is missing or the final screen is unconfirmed, report that row as unverified. Never substitute a different role.

## Check design tokens and shared components

Use this procedure when a change affects styling or introduces a control. Keep the source revision and the running build in sync. Run the bundled [source helper](scripts/design-evidence.mjs) from the target project's working directory, in a trusted checkout only. Resolve the script path relative to this guide. Use the merge base with the target branch for a branch review, and omit the revision only for local edits against HEAD.

```bash
node .agents/skills/ui-review-kit/scripts/design-evidence.mjs "$(git merge-base origin/main HEAD)"
```

The helper prints JSON with `tokens`, `components` and `unverified`. It reads CSS custom properties in `.css`, `.scss` and `.less` files and static JSX imports and uses in changed files. Treat empty results, missing definitions and `unverified` entries as leads for follow-up. The [helper scope](https://github.com/chaeho95/ui-review-kit/blob/main/docs/design-evidence.md#source-evidence-helper-scope-and-boundaries) lists what it reads and what you must check yourself, such as path aliases, Sass and Less variables, CSS-in-JS and specificity. If the helper or parser is unavailable, inspect the diff and search the project directly.

If the project supplies a design policy, run the helper with `HEAD --policy policy.json` and check the returned source locations against visible IDs. Keep unresolved bindings separate from mismatches. See the [policy format](https://github.com/chaeho95/ui-review-kit/blob/main/docs/design-evidence.md#check-a-design-policy).

Write a review table from `tokens` and `components`: one row per relevant token or control with its declaration or import, use sites, rendered evidence, verdict and recommended action. Follow the [review procedure](https://github.com/chaeho95/ui-review-kit/blob/main/docs/design-evidence.md#review-procedure) to trace each value to its token and each control to its shared implementation. Verify every candidate against the project rules and the active theme in the browser before you call it a violation. Distinguish a confirmed match, a confirmed deviation and an unverified candidate. A screenshot alone cannot prove component reuse, and a passing visual diff can hide a hard-coded value.

## Verify the fix

Repeat the original check in a fresh output directory. Compare the same route, viewport and policy before and after the fix. A passing policy can still have visual changes or capture warnings. Show those to the reviewer before you mark the issue resolved. Then run the affected routes at desktop and mobile widths. Add `--crawl` or `crawl: true` to follow same-origin links.

Report which routes and viewports passed, which issues remain and the paths to both reports. Keep credentials, storage state and private page content out of shared summaries.

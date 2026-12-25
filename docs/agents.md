[ui-review-kit](../README.md) / [Guides](README.md) / Automate

# Review with an AI agent

An agent can run every check of this tool and read the findings as JSON. Connect it to the [MCP server](mcp.md), or let it run the CLI in a terminal. The [guide for agents](#install-the-agent-guide) tells it which field to read first.

## Ask for a review

Ask the agent to check one route and show the evidence before it changes the app.

> Compare the two running builds at http://127.0.0.1:4173 and http://127.0.0.1:4174 on /pricing at mobile width. Read the capture warnings. Show me the changed region and the report path. After a fix, repeat the same check and list any remaining differences.

For a CLI agent, add `--json --no-open` to a comparison. Keep stdout even when the process exits 1. For an MCP client, read `ok` and `checks` in the first text block. A tool error has `isError` and a recovery hint. A completed check can fail its policy without a tool error.

Read `nextSteps` before you edit the app. If a check has `captureWarnings`, verify that the screenshot shows the intended page and role. For example, a sign-in page can have a broken image that never appears on the dashboard. Restore the expected state and rerun that check before you fix the dashboard.

Give the reviewer `reportHtmlPath` for a comparison or `screenshotPath` for an inspection. Pass the output directory, route and viewport from that run to `get_visual_diff`. For a size change use `"region": "size"`. Use a numeric region only when it appears in `visual.regions`. Confirm intentional changes with the reviewer. Save each run in a separate directory if you need both reports.

## Install the agent guide

Version 0.12.2 includes a [guide](https://github.com/chaeho95/ui-review-kit/blob/v0.12.2/SKILL.md) and a source helper for agents. After you install the package as a development dependency, run this command at the root of your app.

```bash
pnpm exec urk init --skill
```

The command copies `SKILL.md` and `scripts/design-evidence.mjs` to `.agents/skills/ui-review-kit/`. It keeps an existing file with other content. After an upgrade, review any local edits and add `--force` to replace the files. [`urk doctor`](cli.md#set-up-a-project) warns when the guide and the CLI have different versions.

Antigravity CLI and the desktop app can read this [workspace skill](https://antigravity.google/docs/skills/). To use the MCP tools alone, skip this step.

## Review sign-in and role-specific screens

Build a route-by-role table from the product requirements, route guards and test fixtures. Include a guest, a permitted role and a restricted role when the project defines them. Record the expected destination and a visible landmark for each row. Mark expectations without a source as unverified. [Check pages behind a sign-in](auth.md) has the commands, and [Compare screens by role](scenarios.md) has the format of a plan.

1. Use only approved test fixtures. Keep credentials and saved state contents out of the conversation and reports. Use a separate output directory for every role and attempt. For a guest, omit `storageState` and headers in MCP. Use `--no-config` for a guest CLI run so the project config cannot supply a signed-in state.
2. Check each build with `inspect_url` first. Read `captureWarnings` and verify the landmark in the screenshot. A redirect, sign-in form or access denial may be correct for one role and a coverage gap for another. A sign-in form can return HTTP 200 at the requested URL.
3. Compare the same role on both builds with the same routes and viewports. A comparison accepts one state file for both builds. If the two environments require separate states, keep the inspections separate and mark the automated comparison unverified. Keep the original exit code.
4. Give the reviewer the role label, route, viewport, expected and observed screen, warnings, verdict and local evidence path. Use `get_visual_diff` with the matching output folder. If a required fixture is missing or has expired, report that row as unverified. Never substitute a different role.

End each role's scenario plan with a `visible` step for its expected screen. If the final check is missing or the CLI cannot confirm it after capture, mark coverage as unverified until you confirm both screenshots. Rerun with a specific landmark in a fresh output directory. For failed scenarios, skip old reports and check each role for `failure.side`, `failure.step` and `failure.hint`.

## Verify a noninteractive run

Start with one route and a fresh output directory. Ask the agent to use `inspect_url` and retrieve the screenshot with `get_visual_diff`. Confirm that the file exists and that the agent can describe a detail visible in the screenshot. A policy failure with exit code 1 still provides evidence.

After a fix, keep the same route, viewport and sign-in state. Choose a new `out` directory so the first screenshot stays available. For example, ask the agent to run this check.

> Recheck /pricing on mobile with the same account. Save the result in a new folder. Read both screenshots and report the overflow measurements, any capture warnings and both file paths.

If a client cannot ask for approval, check for canceled tool calls before you troubleshoot Chromium. Codex can cancel calls in a noninteractive session. Antigravity CLI can report `SUCCESS` with an empty response and entries in `denied_actions`. Use an interactive session or your client's approved tool policy. The five check tools write files. `get_visual_diff` and `compare_history` only read saved evidence.

## Sections that moved

Links from earlier versions lead here.

- <a id="connect-an-mcp-client"></a>[Connect an MCP client](mcp.md#connect-a-client)
- <a id="tool-annotations"></a>[Tool annotations](mcp.md#tool-annotations)
- <a id="approval-prompts"></a>[Approval prompts](mcp.md#approval-prompts)
- <a id="handle-large-screenshots"></a>[Handle large screenshots](mcp.md#handle-large-screenshots)
- <a id="retry-a-failed-tool-call"></a>[Retry a failed tool call](mcp.md#retry-a-failed-tool-call)
- <a id="share-a-read-only-report"></a>[Share a read-only report](mcp.md#share-a-read-only-report)
- <a id="check-design-tokens-and-shared-components"></a>[Check design tokens and components](design-evidence.md)
- <a id="source-evidence-helper-scope-and-boundaries"></a>[Source evidence helper scope and boundaries](design-evidence.md#source-evidence-helper-scope-and-boundaries)
- <a id="review-procedure"></a>[Review procedure](design-evidence.md#review-procedure)
- <a id="check-a-design-policy"></a>[Check a design policy](design-evidence.md#check-a-design-policy)

[Previous: GitHub Actions and CI](ci.md) | [All guides](README.md) | [Next: MCP server](mcp.md)

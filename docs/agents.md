# Review with an agent

Ask the agent to check one route and show the evidence before it changes the app.

> Compare the two running builds at http://127.0.0.1:4173 and http://127.0.0.1:4174 on /pricing at mobile width. Read the capture warnings. Show me the changed region and the report path. After a fix, repeat the same check and list any remaining differences.

For a CLI agent, add `--json --no-open` to a comparison. Keep stdout even when the process exits 1. For an MCP client, read `ok` and `checks` in the first text block. The [version table](upgrading.md) lists the additional fields in 0.5.1. A tool error has `isError` and a recovery hint. A completed check can fail its policy without a tool error.

Read `nextSteps` before you edit the app. If a check has `captureWarnings`, verify that the screenshot shows the intended page and role. For example, a sign-in page can have a broken image that never appears on the dashboard. Restore the expected state and rerun that check before you fix the dashboard.

Give the reviewer `reportHtmlPath` for a comparison or `screenshotPath` for an inspection. Pass the output directory, route and viewport from that run to `get_visual_diff`. For a size change use `"region": "size"`. Use a numeric region only when it appears in `visual.regions`. Confirm intentional changes with the reviewer. Save each run in a separate directory if you need both reports.

## Install the agent guide

Version 0.12.1 includes a [guide](https://github.com/chaeho95/ui-review-kit/blob/v0.12.1/SKILL.md) and a source helper for agents. After you install the package as a development dependency, run this command at the root of your app.

```bash
pnpm exec urk init --skill
```

The command copies `SKILL.md` and `scripts/design-evidence.mjs` to `.agents/skills/ui-review-kit/`. It keeps an existing file with other content. After an upgrade, review any local edits and add `--force` to replace the files. [`urk doctor`](cli.md#set-up-a-project) warns when the guide and the CLI have different versions.

Antigravity CLI and the desktop app can read this [workspace skill](https://antigravity.google/docs/skills/). To use the MCP tools alone, skip this step.

## Check design tokens and shared components

Give the agent access to the matching source checkout and the running app. The [agent guide](https://github.com/chaeho95/ui-review-kit/blob/v0.12.1/SKILL.md#check-design-tokens-and-shared-components) explains how to trace styles and imports, then verify their effect in the browser. The CLI and MCP tools capture runtime evidence. The agent checks project conventions in the source.

In a trusted Git checkout, the agent can run the source helper to collect CSS custom property definitions and references, plus static JSX imports and uses with file and line numbers. It compares the working tree with HEAD by default. Pass the review base for committed changes. For example, after you install the workspace skill, run this command from your project root.

```bash
node .agents/skills/ui-review-kit/scripts/design-evidence.mjs "$(git merge-base origin/main HEAD)"
```

The helper follows CSS aliases and nested `var()` fallbacks across tracked stylesheets. Version 0.7.19 lists every token in an edited stylesheet. From 0.8.0 the helper lists the tokens that the edited lines define or use. An edited or removed selector or at-rule counts for every declaration in its block, and a new file counts in full. A token that an edit removed from a declaration stays in the report with its remaining locations. For each edited definition, the helper also lists the aliases that depend on it and where those aliases appear. An edited `@import`, `@layer` order or `@namespace` statement counts for every token in that file. The helper works by line: when one line holds several declarations, an edit to any of them counts for all tokens on that line. An edited declaration also counts for each token declaration with the same selector and property in any tracked stylesheet, because the edit can change which value wins. The helper compares selector text and property names only. It does not weigh specificity, shorthand properties or source order, so trace other overrides in the diff yourself. The results include candidates from every theme. Check the active value in the browser before you report a mismatch. Escaped CSS identifiers and generated styles need manual review.

When you rename or remove a CSS token, check its remaining uses and aliases. The helper reads the old definition names from the comparison commit and lists locations in the current checkout. Version 0.7.19 searches unchanged files only when they end in `.css`. From 0.8.0 the helper also reads `.scss` and `.less` files for CSS custom properties. The helper does not follow Sass or Less variables, mixins or the indented `.sass` syntax. It does not list uses in CSS-in-JS or inline styles, so search the project for the old name as well. An empty `definitions` list can also mean that a dependency or a generated stylesheet supplies the value.

The helper prints JSON to stdout and reads the project's installed TypeScript parser for JSX. It works with TypeScript 5, 6 and 7. With TypeScript 7, the helper starts the native compiler that the package installs for the current platform, which needs Node.js 20.16 or later. If it cannot start, the helper still reports CSS tokens and lists each JS and TS file under `unverified`. It also lists skipped files and dynamic imports there. Use these limits to decide what you can report.

| Evidence                   | What to verify                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| CSS custom property        | Check the active theme, cascade, and computed value on the rendered element.                                                        |
| Static JSX import          | Trace any re-export or wrapper and confirm that the control appears on the tested route.                                            |
| Missing or uncertain match | Inspect dynamic imports, generated styles, and framework templates manually. Mark the result as unverified until you have evidence. |

### Source evidence helper scope and boundaries

The helper is a small static reader that points you to source lines. Its scope is frozen: it gains no new parsers or syntax. Verify everything outside this scope in the browser with the CLI or MCP tools, or search the project yourself.

| Supported                                                                                         | Out of scope                                                                                  |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| CSS custom property (`--*`) definitions and uses in `.css`, `.scss` and `.less` files             | Sass and Less variables, mixins and functions, and the indented `.sass` syntax                |
| Tokens on edited or removed lines, with the same selector and property matched across stylesheets | Specificity, shorthand properties and source order in the cascade                             |
| Static JSX imports and uses, read with the project's TypeScript 5, 6 or 7                         | Vue, Svelte and other template formats                                                        |
| Relative named re-exports and an `export *` statement with one providing module                   | `tsconfig` path aliases, package aliases, bundler plugins and `export * as` namespace exports |
| Top-level `const` aliases and direct namespace exports such as `UI.Button`                        | Mutable aliases, wrappers, dynamic imports and CSS-in-JS or inline styles                     |

> Review the pricing page on mobile and desktop. Trace the plan cards' colors and spacing to theme tokens. Check whether the upgrade button uses the shared button component. For each finding, show the rule, file and line, screenshot and report path. List any states you could not check. After a fix, repeat the comparison and flag any visible differences.

### Review procedure

Write a review table from `tokens` and `components` without asking the user to locate the files. Include one row per relevant token or control with its declaration or import, use sites, rendered evidence, verdict and recommended action. Group repeated uses. Keep the raw inventory local.

Check the full JSX name. A reference to `Button.Icon` cannot establish use of `Button` as the rendered control. Treat a JSX ID as uncertain if a later spread or dynamic ID can replace it. A final literal ID can identify a source candidate. Verify that the component forwards it to the expected element. For an edited token definition, follow the reported aliases to their uses in other stylesheets. For `currentColor`, compare the inherited text color with the element's own color. Confirm which branch the browser used before you recommend a change.

1. Read the project's design guidelines and the changed files. Locate the theme definitions, token aliases, shared component exports and relevant examples. Use the project's own conventions to decide which values and controls require reuse.
2. Trace each changed color, spacing value, radius and text style from the rendered element to the winning CSS rule and its token definition. Follow aliases through theme overrides, utility classes and CSS variables. Check fallbacks and inline styles. Record a literal as a violation only if a project rule applies and a matching semantic token exists.
3. Follow imports through re-exports and wrappers to the shared implementation. Compare the local control with the supported variants, accessible name, focus behavior and states. Document a justified exception if the shared component cannot meet the requirement.
4. Run the affected route at desktop and mobile widths. Use the same data and state in both builds. Read capture warnings and open the relevant image with `get_visual_diff`. Use browser inspection for computed values and interactive states when available. Record which themes, states and widths you checked.
5. Report each finding with the rule, source file and line, expected token or component, observed implementation, route, viewport and evidence path. Mark missing source, uncertain build identity and untested states as unverified.

After a fix, check the source again and repeat the same comparison in a fresh directory. Confirm that a reuse-only change preserves appearance and behavior. Give the reviewer both report paths and any unresolved exceptions.

### Check a design policy

Install the CLI and TypeScript 5, 6 or 7 in the target Git project and copy the matching guide. Save this file as `policy.json`.

```json
{
  "url": "http://127.0.0.1:3000/settings",
  "rules": [
    {
      "id": "save",
      "source": "./ui",
      "imported": "Button",
      "property": "color",
      "token": "--accent"
    }
  ]
}
```

```bash
node .agents/skills/ui-review-kit/scripts/design-evidence.mjs HEAD --policy policy.json
```

Each rule joins a literal JSX ID to one visible DOM element. Use a unique ID across the checkout. An ID can use a quoted string, a template literal without substitutions, parentheses or TypeScript assertions such as `as const`, `satisfies` and a trailing `!`. A type annotation cannot turn a dynamic value into a fixed ID. The helper checks the module and exported name, then compares the computed `color` or `background-color` with the custom property on that element. The color check uses the target element's color scheme for `light-dark()`. For `currentColor`, the helper compares text against the inherited color and backgrounds against the element's text color. A matching color alone cannot prove that the CSS used `var()`. Confirm the declaration in source. The helper recognizes named imports, direct namespace exports such as `UI.Button` and top-level `const` aliases such as `const Save = Button` or `const Save = UI.Button`. It follows direct assignments in declaration order. Token names can include non-ASCII letters such as `--강조색`. A nested component such as `Button.Icon`, a dynamic ID, a duplicate match or an unresolved binding requires manual review.

The helper waits up to three seconds for all targets together. A missing, transparent or duplicate target stays `unverified`. A redirect to another origin, path or hash route (`#/` or `#!/`) stops the check. Verify the role in the live app if the sign-in screen uses the same address.

In source reports, `components[].reexports` lists each explicit named re-export with its file, line, module and original name. The helper follows relative imports with one matching JS or TS file or directory index. A `.js` or `.jsx` specifier also matches the TypeScript source with the same stem. A specifier of `.` or `..`, or one that ends with a slash, matches a directory index only. From 0.8.0 the list also has an `export *` statement when exactly one of the starred modules provides the name. If two or more provide it, the helper stops and names the file under `unverified`. Check package aliases, `tsconfig` path aliases and ambiguous paths manually. A cycle appears under `unverified`.

Policy rules compare the import path as written. If a barrel file re-exports a shared component, use the public import path in the policy and inspect the re-export. A local wrapper requires manual confirmation.

Read `checks[].locations` for source lines and `component` and `color` for separate verdicts. The command exits with 0 for agreement, 1 for a mismatch, or 2 for an incomplete check or execution error. An incomplete check takes precedence.

## Review sign-in and role-specific screens

Build a route-by-role table from the product requirements, route guards and test fixtures. Include a guest, a permitted role and a restricted role when the project defines them. Record the expected destination and a visible landmark for each row. Mark expectations without a source as unverified. The [sign-in guide](auth.md) has the commands and the scenario plan format.

1. Use only approved test fixtures. Keep credentials and saved state contents out of the conversation and reports. Use a separate output directory for every role and attempt. For a guest, omit `storageState` and headers in MCP. Use `--no-config` for a guest CLI run so the project config cannot supply a signed-in state.
2. Check each build with `inspect_url` first. Read `captureWarnings` and verify the landmark in the screenshot. A redirect, sign-in form or access denial may be correct for one role and a coverage gap for another. A sign-in form can return HTTP 200 at the requested URL.
3. Compare the same role on both builds with the same routes and viewports. A comparison accepts one state file for both builds. If the two environments require separate states, keep the inspections separate and mark the automated comparison unverified. Keep the original exit code.
4. Give the reviewer the role label, route, viewport, expected and observed screen, warnings, verdict and local evidence path. Use `get_visual_diff` with the matching output folder. If a required fixture is missing or has expired, report that row as unverified. Never substitute a different role.

End each role's scenario plan with a `visible` step for its expected screen. If the final check is missing or the CLI cannot confirm it after capture, mark coverage as unverified until you confirm both screenshots. Rerun with a specific landmark in a fresh output directory. For failed scenarios, skip old reports and check each role for `failure.side`, `failure.step` and `failure.hint`.

## Connect an MCP client

Use the project installation when possible. Run `pnpm add -D ui-review-kit@0.12.1` and install Chromium before the first check. Confirm that `pnpm exec urk --version` prints `v0.12.1`. Restart the client after an upgrade. From the project root, register one local stdio server in your chosen client. For a client that reads an `mcpServers` file, `pnpm exec urk init --mcp` prints the entry with absolute paths.

```bash
# Antigravity CLI
agy mcp add ui-review-kit "$(node -p 'process.execPath')" "$(node -p "require('node:path').resolve('node_modules/ui-review-kit/dist/index.js')")" mcp
agy mcp list

# Codex CLI
codex mcp add ui-review-kit -- "$(node -p 'process.execPath')" "$(node -p "require('node:path').resolve('node_modules/ui-review-kit/dist/index.js')")" mcp
codex mcp get ui-review-kit

# Claude Code
claude mcp add ui-review-kit -- "$(node -p 'process.execPath')" "$(node -p "require('node:path').resolve('node_modules/ui-review-kit/dist/index.js')")" mcp
claude mcp get ui-review-kit
```

Check the command and arguments in Codex, the connection status in Claude Code or the enabled state in Antigravity CLI. Start a new session and ask the agent to run `inspect_url` against your local server. Ask for the route, viewport, capture warnings and screenshot path. This first check confirms the agent can reach Chromium and read the result.

### Tool annotations

Each tool states all four MCP annotation hints, so a client does not fall back to a default. A client can use them to decide when to ask for approval.

| Tool                                       | `readOnlyHint` | `destructiveHint` | `idempotentHint` | `openWorldHint` |
| ------------------------------------------ | -------------- | ----------------- | ---------------- | --------------- |
| `inspect_url`, `compare_urls`, `audit_url` | `false`        | `false`           | `false`          | `true`          |
| `run_scenario`                             | `false`        | `true`            | `false`          | `true`          |
| `compare_git_ref`                          | `false`        | `true`            | `false`          | `true`          |
| `get_visual_diff`, `compare_history`       | `true`         | `false`           | `true`           | `false`         |
| `get_review_summary` (`mcp-http` only)     | `true`         | `false`           | `true`           | `false`         |

The five check tools open the target pages and write a report and images to the `out` directory. A second call replaces the files of the earlier run in the same `out`. `inspect_url`, `compare_urls` and `audit_url` only open URLs that already run, and they edit neither the source files nor the Git work tree.

`compare_git_ref` runs `serveCmd` and `baseSetupCmd` in a shell, and those commands can change anything your user account can. It declares `destructiveHint: true` so that a client asks for approval before the call. The hint does not block a command, and each client decides how to use it. Review the commands as you would in a terminal.

`run_scenario` declares `destructiveHint: true` too, because its steps click and type in the target app and can change or delete data. Read the plan before you approve the call and use test accounts. `get_visual_diff` reads one saved image and `compare_history` reads saved reports.

The [shared report server](#share-a-read-only-report) has two tools, `get_review_summary` and its own `get_visual_diff`. Both read the saved report and declare the same four read-only hints.

### Approval prompts

These clients ran on macOS on 2026-12-25, Codex and Claude Code against version 0.12.0 and the others against 0.12.1. The five check tools are all tools except `get_visual_diff` and `compare_history`. In the windows of the desktop apps, Antigravity and Claude got only `compare_git_ref` and `run_scenario`, and ChatGPT got only `compare_git_ref`.

| Client                                                                                | Asked before                                                                              | Ran without asking                   |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------ |
| Codex CLI 0.180.0, `approval_policy = "on-request"`                                   | The five check tools                                                                      | `get_visual_diff`, `compare_history` |
| Codex inside ChatGPT for macOS 26.1218.51550, same policy                             | The five check tools                                                                      | `get_visual_diff`, `compare_history` |
| ChatGPT for macOS 26.1218.51550, permission `Ask for approval`                        | `compare_git_ref`                                                                         | None                                 |
| Claude Code 2.1.357, permission mode `default`                                        | `inspect_url`, `compare_git_ref`, `run_scenario`, `get_visual_diff` and `compare_history` | None                                 |
| Antigravity CLI 1.6.4, auto mode                                                      | The five check tools                                                                      | `get_visual_diff`, `compare_history` |
| Antigravity CLI 1.6.4, default mode                                                   | `compare_git_ref`, `run_scenario`, `get_visual_diff` and `compare_history`                | None                                 |
| Antigravity for macOS 2.43.1, auto mode                                               | `compare_git_ref`, `run_scenario`                                                         | None                                 |
| Claude for macOS 20.3155.1, manual permission mode                                    | `compare_git_ref`, `run_scenario`                                                         | None                                 |
| Claude for macOS 20.3155.1, automatic permission mode                                 | None                                                                                      | `compare_git_ref`, `run_scenario`    |
| Codex CLI 0.180.0, `approval_policy = "never"`, `sandbox_mode = "danger-full-access"` | None                                                                                      | `compare_git_ref`, `run_scenario`    |

The last two rows show that a hint does not stop a client with such a setting. It starts `serveCmd` or the steps of a plan at once, so check the approval setting of your client before you give an agent these tools.

The request in Codex holds every argument, so you can read `serveCmd` before you accept. For `run_scenario` it holds only the path of the plan. Open the file to see the steps. Codex can remember an approval for the session or for good. Approve `compare_git_ref` one call at a time, because the next call can hold another command.

The question in Antigravity CLI names only the server and the tool. Press `ctrl+o` to read `serveCmd` and the other arguments before you answer. The windows of Antigravity, Claude and ChatGPT show them with the question.

In Claude and ChatGPT the permission menu of the chat decides whether you get the question. Choose the manual mode in Claude and `Ask for approval` in ChatGPT. Claude keeps the last choice for a new chat.

If you refuse, the agent gets an error such as `user rejected MCP tool call`, and the check stays unverified. Antigravity CLI ends the turn and waits for your next message.

### Verify a noninteractive run

Start with one route and a fresh output directory. Ask the agent to use `inspect_url` and retrieve the screenshot with `get_visual_diff`. Confirm that the file exists and that the agent can describe a detail visible in the screenshot. A policy failure with exit code 1 still provides evidence.

After a fix, keep the same route, viewport and sign-in state. Choose a new `out` directory so the first screenshot stays available. For example, ask the agent to run this check.

> Recheck /pricing on mobile with the same account. Save the result in a new folder. Read both screenshots and report the overflow measurements, any capture warnings and both file paths.

If a client cannot ask for approval, check for canceled tool calls before you troubleshoot Chromium. Codex can cancel calls in a noninteractive session. Antigravity CLI can report `SUCCESS` with an empty response and entries in `denied_actions`. Use an interactive session or your client's approved tool policy. The five check tools write files. `get_visual_diff` and `compare_history` only read saved evidence.

### Connect a desktop client

For a desktop client that launches outside the project, use absolute paths. Run `node -p "process.execPath"` and `node -p "require('node:path').resolve('node_modules/ui-review-kit/dist/index.js')"` in the project root. Use the first path as `command` and the second as the first argument, followed by `"mcp"`. Set an absolute `out` and pass the repository path as `cwd` to `compare_git_ref`. Check that the client lists the seven tools below.

These desktop clients ran the first four tools against version 0.7.18 on macOS. `audit_url`, `run_scenario` and `compare_history` are newer. The Codex program inside the ChatGPT app ran all seven tools of version 0.12.0, without the window of the app. On 2026-12-25 Claude 20.3155.1, Antigravity 2.43.1 and ChatGPT 26.1218.51550 started version 0.12.1 after the same registration, and Claude ran `compare_git_ref` and `run_scenario` with it. Other clients and operating systems are untested.

| Desktop client    | Version       | How to register the server                                            |
| ----------------- | ------------- | --------------------------------------------------------------------- |
| Claude            | 19.39161.7    | Add the server under `mcpServers` in `claude_desktop_config.json`.    |
| Antigravity       | 2.42.0        | Run `agy mcp add`. The app reads the same configuration as the CLI.   |
| ChatGPT for macOS | 26.1215.61830 | Run `codex mcp add`. The app reads the same configuration as the CLI. |

Quit and reopen the client after you register or remove the server. Give the agent an absolute `out` for each run. An agent cannot see whether its client showed an approval prompt, so confirm the tool calls in the client yourself.

If your client can launch pnpm and you want the published CLI, use this `mcpServers` configuration. The server reserves stdout for JSON-RPC and sends diagnostics to stderr.

```json
{
  "mcpServers": {
    "ui-review-kit": {
      "command": "pnpm",
      "args": ["dlx", "ui-review-kit@0.12.1", "mcp"]
    }
  }
}
```

| Tool              | When to call it                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------ |
| `inspect_url`     | Check one `url` and read the screenshot paths.                                                         |
| `compare_urls`    | Compare `baseUrl` with `headUrl` and save both reports.                                                |
| `compare_git_ref` | Run `serveCmd` in two checkouts. The default `baseRef` is `main`.                                      |
| `get_visual_diff` | Fetch one saved PNG as an image block. Use the same `out`, `route` and viewport name as the check.     |
| `audit_url`       | Check accessibility and design on one `url`. See a capture with `get_visual_diff` and `kind: "audit"`. |
| `run_scenario`    | Compare roles after ordered steps from a saved `plan` file.                                            |
| `compare_history` | Count what changed between saved `reports` over time.                                                  |

For example, after a mobile comparison, call `get_visual_diff` with `{"route":"/pricing","viewport":"mobile","kind":"diff","out":".ui-review-kit"}`. The other image kinds are `base`, `head`, `overlay`, `inspect` and `audit`. For `audit`, set `route` to the path and query of the audited `url`, for example `/pricing?plan=pro`. The `diff` image is a transparent mask, so prefer `overlay` to see where the change is: it draws the changed pixels, a box around each region and an amber wash over a size change on a faded head screenshot. Add `"region":0` to crop any comparison image to one changed region at full resolution, or `"region":"size"` to crop to the area that only one screenshot covers after the page grew or shrank. The response metadata lists the regions and that area. For `tablet:768x1024`, request `tablet`. The check tools return JSON text without embedded screenshots. Keep the JSON indexes in the images directory with the PNGs. Each index maps the latest run of its kind to its image files.

`audit_url` takes one final `url` and follows the [page review guide](audit.md). `failOn: "accessibility"` sets `ok` to false for a confirmed violation. `run_scenario` takes the path of a [scenario plan](auth.md#compare-roles-and-interactions) and returns one entry per role. Use the `out` of that role with `get_visual_diff` and give the reviewer `indexHtmlPath`, which links every role report. An exit code of 2 in the result means that at least one role was not verified, while the other roles keep their evidence. Neither tool reads `ui-review-kit.config.json`.

`compare_history` takes `reports`, two or more paths of `report.json` files from comparisons, oldest first. It returns the JSON of the [history command](reports.md#compare-report-history) with `nextSteps`, and it opens no browser.

Every tool except `get_visual_diff` declares an `outputSchema` and returns its JSON twice: as `structuredContent` and as the text block that earlier versions returned. The schema names the main fields and allows others, so read it as a minimum. An error result has the text block only.

Read the [agent guide](https://github.com/chaeho95/ui-review-kit/blob/v0.12.1/SKILL.md) for the repair loop and error codes.

### Handle large screenshots

The stdio server limits each image response to 10 MiB (10485760 bytes). This includes the encoded PNG, metadata and JSON-RPC envelope. If the image exceeds the limit, the tool returns a text error and keeps the connection open. Request a smaller region from `visual.regions` or open the report locally. For an inspection, open the saved PNG.

If your client accepts larger frames, set `UI_REVIEW_KIT_MCP_MAX_IMAGE_FRAME_BYTES` in the server environment to a positive integer within the client's limit. For example, use `33554432` for a client configured for 32 MiB. Restart the server after a change. This setting controls image responses over stdio only.

## Retry a failed tool call

For `BROWSER_MISSING`, run the command in `hint` on the machine that runs the MCP server. It matches the installed Playwright version. Retry the same call after Chromium installs.

If the client rejects an argument, check the tool schema. For a tool error, read the first text block for `code`, `message` and `hint`. Correct the cause and repeat one route at one viewport before you expand the check.

For `compare_git_ref`, verify `cwd`, `serveCmd` and `readyPath` first. The server startup limit is `readyTimeout` (30000 ms). Each page has a separate `timeout` (15000 ms). Allow enough time in the client for setup, startup and all captures. If the client stops waiting, confirm the previous run has finished before you reuse its output directory.

## Share a read-only report

Choose a trusted comparison report and inspect the screenshots and route names before you share them. Set `UI_REVIEW_KIT_MCP_TOKEN` in the server environment with a fresh random secret from your secret manager. Use 32 to 256 printable ASCII characters without spaces. Keep it out of command arguments, source files, and chat.

```bash
pnpm exec urk mcp-http .ui-review-kit/report.json --port 8765
```

Connect a native [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) MCP client to `http://127.0.0.1:8765/mcp`. Configure bearer authentication in the client with the same secret. For another machine, use an authenticated private tunnel that forwards the same loopback address and port. Keep the endpoint off the public network. The server accepts POST requests without a browser Origin header.

Call `get_review_summary` for counts and zero-based check indexes. Pass `{"index":0,"kind":"diff"}` to `get_visual_diff` for the first image. Choose `base`, `head`, or `diff`. The server keeps one snapshot in memory. Restart it to load another report or rotate the token. Stop it with Ctrl+C. Both tools declare [read-only hints](#tool-annotations). Use stdio for live comparisons and Git commands.

[Back to the guides](../README.md#guides)

[ui-review-kit](../README.md) / [Guides](README.md) / Project

# Upgrade notes

## Upgrade to 0.12.3

Run `pnpm add -D ui-review-kit@0.12.3` in the project and restart your MCP client. Review any local edits in the agent guide, then run `pnpm exec urk init --skill --force` to [refresh it](agents.md#install-the-agent-guide). This patch keeps the exit codes, the fields of the JSON output, report schema `0.1` and the names of all options, MCP tools and action inputs of 0.12.0.

A workflow that pins the action to `v0.12` gets this version without a change. If it pins `v0.11`, it stays on the 0.11 line. Change the pin to `chaeho95/ui-review-kit@v0.12` to move, and read [the runs that can end with another result](#results-that-can-differ) first.

On Windows, a run now waits up to two seconds for a file that another program has open. A virus scanner can open each new file for a moment, and Windows lets nobody move or delete the file until then. Up to 0.12.2, the run ended with exit code 2 at once. An audit also left the folder `.audit-in-progress` behind, and every later audit in the same directory stopped until you deleted it.

A temporary folder that cannot be deleted no longer turns a saved result into an error.

A comparison now matches the captures of base and head by the time since each page loaded. Up to 0.12.2, it matched them by their number. When a busy computer held up one capture for two seconds or more, head could show a later state than base, and an unchanged page failed with a visual change or a console error that both builds have.

A check that uses a saved sign-in state now lists a [warning](checks.md#warnings-about-a-capture) if the state holds nothing for the address of the page, or a token in `localStorage` for another port of the same host. Both versions show the same sign-in screen then, and up to 0.12.2 such a comparison passed without a hint. This happens with `--base-ref`, which opens `127.0.0.1` on free ports. The warning does not change the exit code. [Use the state](auth.md#use-the-state) says where a sign-in works.

The warning about expired cookies now also counts cookies that are marked as secure on `localhost`, because the browser sends them there over plain HTTP.

The guides are now split by topic, and [their list](README.md) shows the order. The README is a summary. Links from earlier versions lead to the new pages.

A security problem can now be [reported in private](https://github.com/chaeho95/ui-review-kit/security/policy).

## Changes in 0.12.2

This patch keeps the exit codes, the fields of the JSON output, report schema `0.1` and the names of all options, MCP tools and action inputs of 0.12.0.

An audit that can neither save its results nor put the earlier ones back now keeps the earlier files and names their folder. This can happen on Windows while another program holds a file open. Up to 0.12.1, the audit deleted them. A comparison kept them before, and the names in that folder now contain the name of each file.

If the results of a role in a scenario cannot be saved, its `error` now says why. It named the state file, the page and the steps before.

## Changes in 0.12.1

This patch keeps the exit codes, the JSON output, report schema `0.1` and the names of all options, MCP tools and action inputs of 0.12.0.

The [results page of a scenario](scenarios.md) names the failed checks of each role, such as `/workspace, mobile: 25,433 pixels differ (8.35%), 1 layout issue`. Version 0.12.0 only says that the role failed.

A screen reader now gets words where the report shows a symbol. It says "added" and "removed" for the keys of a JSON response and "Check 1 of 4" for the position. Each copy button in a list names what it copies, and a sentence with numbers in it is read as one piece. Before, the scope of a report was split into ten.

The box with the capture warnings is titled "Capture warnings". The old title, "Capture is incomplete", was wrong for most of them, for example for an expired cookie or an unexpected HTTP status.

## Changes in 0.12.0

The meaning of the exit codes, report schema `0.1` and the names of all options, MCP tools and action inputs stay the same as in 0.11.0.

The first part below lists the runs that can end with another result than in 0.11.0.

### Results that can differ

A comparison now counts [faint color changes](checks.md#faint-color-changes), such as a page background from `#ffffff` to `#f3f4f6` or a button from `#2563eb` to `#1d4ed8`. Version 0.11.0 reported no difference for them, because each pixel changed by less than the Pixelmatch threshold. A run with `--fail-on visual` and a scenario can therefore exit 1 where they exited 0. The default policy only shows such a check as changed. Set `--visual-min-region-pixels 0` to count by `diffRatio` alone, as before. The pixel counts and ratios of recolored areas are higher than in older reports, so take a new baseline before you read a trend with `history`.

A page that still changes after its first capture is captured again until two captures in a row match, for up to about three seconds. Reports show such a page in its [final state](checks.md#screenshots), where they used to show the first capture with a warning. Pages that count up a number or fill a placeholder can therefore look different from an older report, and a page that never comes to rest takes longer. A mask over the moving part avoids the extra time.

[The address of a build](checks.md#addresses-in-findings) no longer makes a finding new. A failed WebSocket, a broken image or another message that names the host, port or folder of its own build now matches between base and head. Earlier versions counted it as a new error, so an unchanged Next.js project could fail with `--base-ref`. In the other direction, an error about one more server is now a new error, for example `http://localhost:4002/health` next to a known error for port 4001. Earlier versions treated the two as the same message.

The path of a target URL [now counts](compare.md#use-a-url-with-a-path). Earlier versions dropped it, so `inspect http://127.0.0.1:3000/pricing` checked `/`, and two previews such as `/pr-1/` and `/pr-2/` on one host were compared as the same page and passed. If you pass a URL with a path and `--routes` that start at the root of the host, remove the path from the URL. When both URLs of a comparison name the same page, the `routes` of a config file are not checked, and a note on stderr says so. The same rule applies to `inspect_url`, `compare_urls`, the action and scenario plans. A full address in `--routes` now ends with exit 2, and a page that answers with an HTTP error on both builds adds a warning.

The base checkout of `--base-ref` and `compare_git_ref` now has [packages of its own](compare.md#compare-your-working-tree-with-git). A change in a shared package of a workspace is found, where earlier versions compared the current package with itself. A build or generated files that Git ignores in such a package still come from your project, and a warning names the package when it changed. Base and head no longer share the cache of a development server. Next.js 16 works without a setup command. Checkout hooks no longer run in the temporary worktree.

The action now follows `failOn` and `crawl` of a config file when the inputs `fail-on` and `crawl` are not set. It used to pass `--fail-on regressions` in every run, so a job with `"failOn": "visual"` in the file can now fail on visual changes. If the package cannot be downloaded, the action reports exit code 2 instead of 1. It installs the browser with the Playwright version of the CLI, where it used to take the version of your project.

### Check your project once

Errors about wrong arguments and config files no longer repeat [a value that can be a secret](privacy.md#keep-credentials-out-of-reports). Earlier versions could print a header value, a password in a URL or the content of a sign-in state, for example when a header was passed without quotes. If that happened in a CI log, replace the secret. A header with an invalid name or a control character in its value now ends with exit 2. The browser sent such a request before, and a Node.js server answered it with an empty HTTP 400 page. A config file or scenario plan that starts with a byte order mark, as some editors on Windows write it, is now accepted.

With pnpm 11 and 12, earlier versions could change the packages of your project during a comparison with `--base-ref` or `compare_git_ref`. If a command or a package is missing since then, delete `node_modules` and run `pnpm install`.

### Speed and size

A comparison loads the base and head page of a check at the same time, which takes about half the time of loading them one after the other. Up to twice as many pages are open at once. Set `--concurrency 1` to load one page at a time. Scenarios still finish the base side before they start the head side.

Diff images are now palette PNGs, which makes them much smaller. The pixels are the same. A script that reads a `*-diff.png` file needs a PNG library that supports palettes, as nearly all do.

A comparison with many large screenshots no longer ends with `Invalid string length` after all pages were captured. Its report [links the screenshots](reports.md#choose-an-output) in `images/`. `report.html` now contains the screenshot of an unchanged check once, which halves the file when nothing changed. `report.json` still has both.

### Fixes

A page with a script that never yields can no longer block a run for good. Depending on the moment in which the page stopped, earlier versions waited without end in a comparison, an inspection, a crawl, a scenario or an audit. The run now ends with exit code 2 after a limit, and the error of a comparison, an inspection or a scenario names the page.

A run that cannot write its results to `--out` or `--markdown-out` now stops before it captures a page, for example when the path is a file or a directory has the name `report.html`. Ctrl+C while a run saves its results no longer loses them: the run finishes the save and then ends with exit code 130. Two runs that end at the same moment in one output directory no longer fail with `ENOENT` or mix their files. An unexpected error always ends with exit code 2. Version 0.11.0 could end `scenario` and `doctor` with a stack trace and exit code 1, which means a failed policy. `scenario`, `history` and `mcp-http` accept `--help`.

A comparison with `--base-ref` or `compare_git_ref` that runs inside a Git hook of a linked worktree now starts the base server in the right directory. Earlier versions started it in the root of the repository when the project was in a subdirectory, and a `--base-setup-cmd` that called Git changed the index of the checkout.

An interrupted comparison with `--base-ref` stops both servers and removes its worktree, also after a Ctrl+C in `npx` or `npm run`. It no longer calls `git worktree prune`, which dropped other worktrees of the project when their folder was on a drive that was not mounted. A temporary folder that cannot be deleted gives a warning on stderr. Earlier versions ended such a run with exit code 2 after the results were printed. When the server command fails in the project as well, the error says so and no longer suggests other packages for the base checkout.

`layout.horizontalOverflow` in the JSON output has a new optional `details` list with one sentence for each element. Before, a dialog that runs past the screen looked like a page without overflow, because `scrollWidth` and `innerWidth` were equal. The terminal no longer counts console warnings as errors in the line of a check. The text output of `audit` writes `1 violation` where it wrote `1 violations`, so read `--json` in a script. `nextSteps` of a scenario role no longer says that the policy passed when the HTTP status is not the expected one. `get_visual_diff` finds routes such as `/docs/v1..v2`, and a route with non-Latin letters in its plain or percent-encoded form.

On Windows, a comparison now opens its report when a folder in the path has `&` or `^` in its name, such as `C:\work\R&D`.

### Report and output fields

`visual.colorChanges` is a new optional field that names recolored areas, for example `#2563eb` to `#1d4ed8`. `visual.summary`, the terminal, the Markdown summary and the report show the largest one. The summary now also says when pixels differ but none of them counts, where it used to say that there are no pixel differences.

Reports now record the [color scheme](checks.md) of the captures in a new optional `colorScheme` field. The viewer shows it next to the viewports. The terminal and the Markdown summary name a dark scheme.

The report viewer now shows selected buttons, tabs and checks in Windows high contrast mode, where they looked like all others before. Addresses wrap on small screens when a reader widens the text spacing, and the headings of the Network tab follow the order that screen readers expect. A screen reader now hears which check or tab a button or a shortcut brought up, and the keyboard focus stays on `Next check` at the last check. Run a comparison again to get a report with these changes.

## Changes in 0.11.0

The exit codes, report schema `0.1`, the first four MCP tools with their inputs and the `audit --json` error shape stay the same as in 0.10.3. The inputs and outputs of the action are unchanged.

The `audit` command accepts [`--header "Name:Value"`](audit.md#choose-a-page-state) for a page that needs a token or a preview header. Repeat the flag for more headers. The value stays out of the reports, the output and the error text. Audits without the flag behave as before.

A [scenario plan](scenarios.md) accepts `routes` and `viewports` lists in place of `route` and `viewport`, and a role accepts [`expectedStatus`](scenarios.md#expect-a-refusal). Existing plans, output folders and exit codes stay the same. A `failure` object also names its `route` and `viewport`. In `report.json`, a check of a role with an expected status has a new optional `documentStatus` field. The HTML report marks a check with an unexpected status as failed. Reports without the field look as before.

A scenario role accepts [`headerEnv`](scenarios.md), a map from a header to the environment variable that holds its value. A scenario also writes `index.html` with links to the report of each role and returns its path as `indexHtmlPath`. A page of another tool with that name is never replaced.

The stdio MCP server has three new tools, so a client now lists seven. [`audit_url`](mcp.md#tool-annotations) runs the accessibility and design review. `run_scenario` runs a saved scenario plan and declares `destructiveHint: true`, because its steps act on the target app. `compare_history` compares saved `report.json` files and only reads. The names, inputs and hints of the first four tools are unchanged. A tool call with a missing storage state file now gets a hint about its argument, where it used to name a CLI command.

The tools that return JSON now declare an `outputSchema` and also return the result as [`structuredContent`](mcp.md#read-the-result). The text block is the same as before, so an existing client needs no change.

Two new commands help with setup. [`urk init`](cli.md#set-up-a-project) creates a config file, installs or refreshes the agent guide and prints an MCP client entry. `urk doctor` checks Node.js, Chromium, the config file and the version of the guide. The bundled guide now lists all seven tools, `headerEnv` and both commands, so refresh your copy.

A scenario plan that cannot run now says what is wrong: a missing file, a JSON syntax error or the [field that breaks a rule](scenarios.md). Both the command and `run_scenario` return this text, and it repeats no value from the plan. A script that matches the earlier fixed `error` sentence needs an update.

`get_visual_diff` accepts `kind: "audit"` and returns a screenshot of `audit_url` or the `audit` command. It needs `images/audit-index.json`, which an audit from this version writes, so run an older audit again.

## Changes in 0.10.3

This patch keeps every contract of 0.10.2: the exit codes, report schema `0.1`, all MCP tools with their inputs and the `audit --json` error shape. A workflow that pins the action to `v0.10` gets this version without a change.

The two tools of the [shared report server](mcp.md#share-a-read-only-report), `get_review_summary` and `get_visual_diff`, now state all four [annotation hints](mcp.md#tool-annotations). They declare `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true` and `openWorldHint: false`. Version 0.10.2 left the hints out, so a client could fall back to the protocol defaults and treat these tools as destructive. Your client may now ask for approval less often when an agent calls them. Tool names, inputs and responses are unchanged, and so are the hints of the four stdio tools.

## Changes in 0.10.2

This patch keeps every contract of 0.10.1: the exit codes, report schema `0.1`, the four MCP tools with their inputs and the `audit --json` error shape. A workflow that pins the action to `v0.10` gets this version without a change.

The MCP tool `compare_git_ref` now declares [`destructiveHint: true`](mcp.md#tool-annotations). It runs `serveCmd` and `baseSetupCmd` in a shell, and version 0.10.1 declared `false`, so a client that trusts the hint could run those commands without approval. Your client may now ask for approval again when an agent calls `compare_git_ref`. The hints of the other three tools, all tool names and all inputs are unchanged.

## Changes in 0.10.1

This patch keeps every contract of 0.10.0: the exit codes, report schema `0.1`, the four MCP tools with their inputs and the `audit --json` error shape. A workflow that pins the action to `v0.10` gets this version without a change. One result can differ: a page with an open dialog cut off at the left edge now fails the layout check.

A damaged [storage state file](auth.md) now gets the same treatment everywhere. The `audit` command stops before the browser starts and says what is wrong with the file. A scenario role reports that reason in `results[].error`. An MCP tool keeps the hint to save the state again, where it used to point at the input schema.

A check now lists a [capture warning](checks.md) when the storage state holds expired cookies for the target site. The `audit` command shows it in each viewport's `warning`. The warning holds a count only and does not change the exit code.

The dialog layout check now also reports content past the left edge of the viewport as a [horizontal overflow](checks.md). A fixed dialog that is cut off below the viewport and cannot be scrolled adds a capture warning.

The Markdown summary keeps its table intact when a route holds a backtick. A route without one renders as before.

The four MCP tools now state every [annotation hint](mcp.md#tool-annotations). The check tools declare `destructiveHint: false`, so a client that treated the missing hint as destructive may ask for approval less often. Tool names and inputs are unchanged.

## Changes in 0.10.0

The CLI keeps its exit codes, the report keeps schema version `0.1` and the four MCP tools keep their names and inputs. Three results can differ from 0.9.0: a crawl lists fewer routes, a page with a wide open dialog fails the layout check, and a damaged storage state file returns another error code. If your workflow pins the action to `v0.9`, change the pin to `v0.10`.

The crawler no longer follows links to sign-out or destructive paths such as `/logout` or `/account/delete`. [Name such a route](checks.md) in `--routes` to check it.

A check now lists a [capture warning](checks.md) when the page opens a native dialog, opens a new tab or window, or receives HTTP 401 or 403 on its own requests. Warnings do not change the exit code.

A scenario plan accepts four more [step kinds](scenarios.md): `hidden`, `hover`, `fill` and `press`. Plans with `click` and `visible` steps run as before. A plan may now end with `hidden` steps after its last `visible` step.

The layout check now reports an open dialog whose content runs past the right edge of the viewport as a [horizontal overflow](checks.md). A page that passed with such a dialog open, for example on a mobile viewport, now fails the default policy.

A storage state file that is empty, cut off or not a saved browser state now stops a check before the browser starts. The error names the file and has the code `INVALID_ARGS`. It used the code `RUNTIME_ERROR` before.

The bundled agent guide now names the sign-in inputs for the CLI and the MCP tools, shows a complete scenario plan and explains the scenario failure reasons.

## Changes in 0.9.0

The CLI keeps report schema `0.1` and exit codes 0, 1 and 2. Pages still render the light theme by default. Existing configurations and the four stdio tools still work. Workflows that pin the action to `v0.8` keep the 0.8 line. Change the pin to `v0.9` to move.

The `audit` and `scenario` commands now accept [`--color-scheme dark`](checks.md). An audit then runs the axe rules, including color contrast, on the dark theme. Both commands read `colorScheme` from `ui-review-kit.config.json` in the working directory and ignore every other key. They now stop with exit code 2 when that file is not a JSON object or holds another `colorScheme` value. The `v0.9` action adds the optional [`color-scheme` input](ci.md#set-the-inputs-of-the-action).

The bundled agent guide is about 40% shorter. It keeps the check loop, the tool choice, the exit codes and the error codes. The role review steps and the design review procedure moved to the [agent reference](agents.md). The [source helper scope](design-evidence.md#source-evidence-helper-scope-and-boundaries) is now fixed: the helper code is unchanged, and it gains no new parsers or syntax.

A user name and password in a `--base`, `--head` or inspect URL no longer appear in `report.json`, `report.html`, standard output or error messages. The browser [signs in with them](privacy.md#keep-credentials-out-of-reports), so a page behind HTTP Basic authentication can now load its own requests. Remove any report that an earlier version wrote from such a URL.

A broken image whose address carries a changing query string, such as a signature or a cache key, no longer counts as a new layout issue on every comparison. The finding now [names the address without the query string](checks.md).

A [live demo report](https://chaeho95.github.io/ui-review-kit/) shows the offline viewer in a browser. The build now fails when the viewer template exceeds 300 KiB, and the CLI source moved into smaller modules. Neither change affects commands, output or tool responses.

## Changes in 0.8.0

Pages still render their light theme by default. Add [`--color-scheme dark`](checks.md), the `colorScheme` config key or the `colorScheme` tool field to capture the dark theme, and use a separate output directory for each scheme.

The [source helper](design-evidence.md) now lists fewer tokens. It reports the tokens that the edited lines define, use or scope, tokens whose declaration competes with an edited declaration of the same selector and property, and every token in a file whose `@import`, `@use` or `@layer` order statement changed. Version 0.7.19 listed every token in an edited stylesheet. If a script counts the entries in `tokens`, review it. The helper also reads `.scss` and `.less` files and follows `export *` statements with one providing module, so `uses` and `components[].reexports` can hold more entries. Field names are unchanged.

In the report viewer, every button is now at least 24 pixels tall.

## Changes in 0.7.19

The source helper reads JSX in projects that install TypeScript 7. It also follows re-exports written with `.js` specifiers or directory paths. Refresh the helper to get both changes. In the report viewer, the summary labels now have a role, so assistive technology can read them.

## Changes in 0.7.18

The MCP server now tells agents which tools write files and how to retrieve screenshots. [Verify a noninteractive run](agents.md#verify-a-noninteractive-run) before you rely on the result. After a fix, use a new output directory to keep the original evidence.

## Fixes in 0.7.17

If Chromium is missing, run the install command from the error in the same environment as the CLI or MCP server. The command uses the installed Playwright version. For [role checks](auth.md), read the affected role's `error` field. For [audits](audit.md), read the top-level `error` string.

For inspections and comparisons, read `nextSteps` first. When a check has [capture warnings](checks.md#warnings-about-a-capture), confirm the page, role and coverage before you act on the findings. The exit codes and policy rules stay the same.

## Fixes in 0.7.16

The stdio server now returns a text error for image frames over 10 MiB so you can retry on the same connection. Request a smaller region or open the saved report. If your client supports larger frames, [set the server limit](mcp.md#handle-large-screenshots) with `UI_REVIEW_KIT_MCP_MAX_IMAGE_FRAME_BYTES`. Overlay requests reuse the decoded mask in memory. Saved images stay intact.

Run the [source helper](design-evidence.md) again to find uses of removed CSS tokens and trace named component re-exports. For a [role check](auth.md) that times out after a click, check the affected build and step before you retry.

## Fixes in 0.7.15

Rerun the [design policy](design-evidence.md#check-a-design-policy) for controls that use a namespace alias such as `const Save = UI.Button`. The helper now links `Save` to the original import. Check nested properties and re-exports manually. For cropped base, head and diff images, `get_visual_diff` now reads only the first 24 bytes of each screenshot it needs solely for dimensions.

## Fixes in 0.7.14

Rerun [role scenarios](auth.md) if the screen can change after a step succeeds. Check both screenshots when the CLI cannot confirm the final landmark after capture. The [design helper](design-evidence.md#check-a-design-policy) now follows direct top-level `const` aliases and accepts token names such as `--강조색`. The [typography checks](audit.md) use rendered paragraph text and exclude hidden copy.

## Fixes in 0.7.13

Rerun [visual comparisons](checks.md) that use wide masks. The shift check measures movement across the remaining columns. The CLI and MCP tools now suggest `region: "size"` for size changes. Use a numeric index only when the selected check lists a region.

## Fixes in 0.7.12

Rerun [role checks](auth.md) for apps that use hash routes. A change such as `#/workspace` to `#/sign-in` adds a warning to captures and audits. The [design policy helper](design-evidence.md#check-a-design-policy) stops if the hash route changes. It also checks `currentColor` against the correct reference color and recognizes literal JSX IDs inside TypeScript `satisfies` expressions.

## Fixes in 0.7.11

Check the [MCP connection](mcp.md#connect-a-client) after you restart. The tools now name the fields to change when you [retry a failed call](mcp.md#retry-a-failed-tool-call). The image tool reads each PNG once per overlay or crop request. Existing reports and screenshots still work.

## Fixes in 0.7.10

Regenerate [comparison reports](reports.md) to use the faster offline viewer. When you switch detail tabs, the viewer reuses the route list and skips repeated validation of the same report. Existing HTML files keep their embedded viewer.

## Fixes in 0.7.9

On phones, the tabs show counts below their labels and the Network table keeps the result next to the status codes. Number shortcuts move focus with the selected tab when you work in the detail pane.

## Fixes in 0.7.8

After you refresh the helper, rerun [design policy checks](design-evidence.md#check-a-design-policy). The helper follows aliases that depend on token definitions in edited files. It recognizes more literal JSX IDs and uses each element's color scheme for `light-dark()`. Confirm the active declaration before you report a mismatch.

## Fixes in 0.7.7

Review [the final screen for each role](scenarios.md#verify-the-final-screen). Scenarios with no steps or a final click now add a capture warning to JSON and HTML. Exit codes stay the same. End each role with a `visible` step for an element unique to the expected screen.

## Fixes in 0.7.6

Keep your current masks and thresholds. Identical PNGs reuse the decoded buffer for the transparent diff. Equal-size screenshots share one mask count for both ratios. See [Measure screenshot comparisons](development.md#measure-screenshot-comparisons) to run the benchmark.

## Fixes in 0.7.5

Rerun [role scenarios](scenarios.md) that open a new document after a click. HTTP 401 and 403 warnings now reflect the main document at capture time. Earlier versions could miss an access denial or keep a warning after access returned. If a sign-in page returns HTTP 200 at the same URL, check a visible element specific to the role.

## Fixes in 0.7.4

[Screenshot comparisons](checks.md#screenshots) now decode identical PNG files once. Existing masks, thresholds and reports work without changes.

## Fixes in 0.7.3

- Refresh the [source helper](agents.md#install-the-agent-guide) to trace CSS aliases across files. Confirm which theme and fallback the browser uses.
- Recheck [component policies](design-evidence.md#check-a-design-policy) for delayed controls. Verify the final page after sign-in and inspect hidden or ambiguous targets marked `unverified`.
- Check [audit screenshots](audit.md) for images below the viewport. Review image warnings and scroll manually if your app creates content on scroll.

## Fixes in 0.7.2

- Use a separate `--out` directory for each concurrent [page review](audit.md). A second audit now exits with code 2 if the first still owns the folder. Run `pnpm exec urk audit --help` to check the available options.
- Maintainers can [verify a published version](development.md#verify-a-published-version) separately from publication. The workflow waits for npm before it tests the installed package.

## Fixes in 0.7.1

- Keep the previous [page review](audit.md) if a viewport fails. A successful rerun removes surplus audit images from the previous report. Give concurrent runs separate output folders.
- Check each viewport for a warning if network requests or fonts take longer than three seconds. Read the error hint on exit 2 before you retry.
- Review long screenshots with the keyboard and open online rule guides from the [offline report](audit.md#navigate-the-offline-report).
- Recheck [component policies](design-evidence.md#check-a-design-policy) after you refresh the helper. A nested JSX member can now return `unverified`. The typography check uses rendered lines and the report lists up to 20 design observations per viewport.

## Features from 0.7.0

- Run [a page review](audit.md) to check accessibility with axe and inspect design observations in an offline report. The new command adds the axe Playwright adapter as a runtime dependency.
- Check [failed scenario steps](scenarios.md) by build and role. The JSON includes a recovery hint.
- Refresh the [design policy helper](design-evidence.md#check-a-design-policy) to handle JSX ID overrides and literal expressions.

## Features from 0.6.0

| Task                                     | New in 0.6.0                                                                              |
| ---------------------------------------- | ----------------------------------------------------------------------------------------- |
| Check a shared component and color token | [Connect a literal JSX ID to a visible element](design-evidence.md#check-a-design-policy) |
| Compare roles and interact with a page   | [Run a scenario with separate state files and ordered steps](scenarios.md)                |
| Compare past runs                        | [Measure coverage changes and matched visual changes](reports.md#compare-report-history)  |
| Review a report from another machine     | [Share a read-only snapshot over MCP](mcp.md#share-a-read-only-report)                    |

## Earlier releases

| Task                                                | npm 0.4.0                                             | npm 0.5.1                                                                  |
| --------------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------- |
| Inspect, compare, use Git or run the four MCP tools | Available                                             | Available                                                                  |
| Read MCP check results                              | Read `ok` and `checks`. Reuse the `out` you supplied. | Also read `exitCode`, `nextSteps` and the absolute `out`.                  |
| Review a signed-in page                             | Check the screenshot against the expected screen.     | Also check warnings for HTTP 401, HTTP 403 and a different destination.    |
| Trace design tokens and JSX imports                 | Requires a separate source checkout.                  | [Install the bundled guide and helper](agents.md#install-the-agent-guide). |

Version 0.5.1 fixes JSX import matches, mixed-case CSS functions, linked helper scripts, and the selected route after a window resize.

See the [0.5.1 guide](https://github.com/chaeho95/ui-review-kit/blob/v0.5.1/docs/upgrading.md) for earlier upgrade steps.

## Upgrade from 0.3

Version 0.4 counts a dense region or a size change of at least 100 pixels as a visual change. With `--fail-on visual`, a small change on a tall page can now exit 1. Set `--visual-min-region-pixels 0` to use the ratio rule alone. The ratio excludes masked pixels.

Base and head PNGs now keep their original dimensions. Use the diff image dimensions for the comparison canvas. Each page gets a second capture to detect movement, so allow extra time in CI.

[Previous: Troubleshooting](troubleshooting.md) | [All guides](README.md) | [Next: Development](development.md)

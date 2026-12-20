# ui-review-kit

ui-review-kit is an MIT-licensed command-line tool for reviewing web pages in Chromium. Inspect one running app for layout problems, console errors and failed requests, or compare two builds to see what changed. A comparison produces an offline HTML report with screenshots, a pixel diff and findings for each route and viewport.

[npm package](https://www.npmjs.com/package/ui-review-kit) | [Source](https://github.com/chaeho95/ui-review-kit) | [Report an issue](https://github.com/chaeho95/ui-review-kit/issues) | [License](https://github.com/chaeho95/ui-review-kit/blob/main/LICENSE)

## Run your first check

Use Node.js 20 or later and pnpm. The commands below use the [published npm package](https://www.npmjs.com/package/ui-review-kit). You can run them from your own project without cloning this repository.

Install Chromium for Playwright, then inspect a running app. Replace the example URL with an HTTP or HTTPS address you can reach from your terminal.

```bash
pnpm dlx playwright install chromium
pnpm dlx ui-review-kit inspect http://127.0.0.1:3000 --routes /
```

The terminal lists findings for desktop and mobile. Open `.ui-review-kit/images/` to see the screenshots. Use [two builds](#compare-two-builds) for an HTML report, or [run the demo](#run-the-repository-demo) if you have no app running.

For repeated checks, install the CLI as a development dependency. Both `ui-review-kit` and `urk` run the same executable.

```bash
pnpm add -D ui-review-kit
pnpm exec urk --version
pnpm exec urk inspect http://127.0.0.1:3000 --routes / --json
```

## Choose a version

| Task                                                | npm 0.4.0                                                                | Source build from `main`                                                |
| --------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Inspect, compare, use Git or run the four MCP tools | Available                                                                | Available                                                               |
| Read MCP check results                              | Read `ok` and `checks`. Reuse the `out` you supplied.                    | Also read `exitCode`, `nextSteps` and the absolute `out`.               |
| Review a signed-in page                             | Check the screenshot against the expected screen.                        | Also check warnings for HTTP 401, HTTP 403 and a different destination. |
| Trace design tokens and JSX imports                 | Use the [source guide and helper](#install-the-agent-guide-from-source). | The build includes both files.                                          |

The [0.4.0 README](https://github.com/chaeho95/ui-review-kit/blob/v0.4.0/README.md) documents that release. The [repository README](https://github.com/chaeho95/ui-review-kit#readme) also covers changes on `main`. To try those changes, [build the repository](#run-the-repository-demo) and use the absolute path to `packages/cli/dist/index.js` with Node in place of `pnpm dlx ui-review-kit`.

## Compare two builds

Start the reference build on port 4173 and the changed build on port 4174. The CLI calls them **base** and **head**.

```bash
pnpm dlx ui-review-kit \
  --base http://127.0.0.1:4173 \
  --head http://127.0.0.1:4174 \
  --routes /,/pricing \
  --markdown-out .ui-review-kit/summary.md \
  --no-open
```

The examples below come from the demo app in this repository, where the changed build restyles the home page and breaks the pricing page. The command prints one line of counts per check and one sentence that says what differs:

```text
ui-review-kit summary: FAIL
Policy: regressions | Exit code: 1
Checks: 4 | Visual changes: 4 | Console errors: 6 | Layout issues: 3 | Network regressions: 2

Route checks:
  / [desktop] diff=13.91% layout=0 console=0 netReg=0
    2 regions changed. Largest: 176,085 px at x=204, y=21, 1032x644. 180,317 pixels differ (13.91%).
  /pricing [mobile] diff=43.21% layout=2 console=3 netReg=1
    6 regions changed. Largest: 28,273 px at x=12, y=244, 363x568. Head is 89px shorter and 157px wider than base. 207,139 pixels differ (43.21%).
```

### Read the report

Open `.ui-review-kit/report.html`. The top row counts checks, failures and each kind of issue. The list on the left holds one entry per route and viewport, and the panel on the right shows the selected check.

![The Visual tab tints the changed parts of the demo home page pink on a gray head screenshot and boxes each changed region.](docs/assets/report-visual-overlay.png)

A check with changed pixels opens in `Overlay`. Read it in this order:

1. The blue line above the screenshot repeats the sentence from the terminal.
2. The head screenshot is gray, and the changed pixels carry a pink tint at 60% opacity. Text under the tint stays readable, so you can see what the change is.
3. A blue box outlines each changed region. The strip on the right edge shows where the regions sit on a long page.

Raise the opacity slider for a solid mask, or select `Mask only` to see the mask without the page.

When the two screenshots differ in size, the report marks the area that only one of them covers. The mobile pricing page below became 157 pixels wider than its 375-pixel viewport. The red dashed line marks the viewport edge, and the amber area is the part that the base screenshot does not have.

![The Visual tab shows the mobile pricing page with a red viewport line and an amber area where the head screenshot is wider than the base screenshot.](docs/assets/report-size-change.png)

| Mode           | Use it to                                                       |
| -------------- | --------------------------------------------------------------- |
| `Overlay`      | Find what changed. Switch the background between head and base. |
| `Slider`       | Drag a divider across the base and head screenshots.            |
| `Side by side` | Read both screenshots at once. The two panes scroll together.   |
| `Blink`        | Flip between base and head in place to catch a one-pixel move.  |
| `Onion`        | Fade the head screenshot over the base screenshot.              |

`Fit` shows the full width and `1:1` shows real pixels. A zoom step keeps the same part of the page in the middle of the stage. In the modes that show the screenshots themselves, a hatch pattern fills the area a smaller screenshot does not cover.

| Key              | Action                                    |
| ---------------- | ----------------------------------------- |
| `J`, `K`         | Next and previous check                   |
| `N`, `Shift`+`N` | Next and previous check that has an issue |
| `1` to `5`       | Visual, Issues, Layout, Console, Network  |
| `[`, `]`         | Previous and next changed region          |
| `+`, `-`, `0`    | Zoom in, zoom out, fit                    |
| `B`, `F`         | Blink mode, full-window comparison        |
| `/`, `S`         | Search routes, hide the check list        |
| `?`              | List every shortcut                       |

The shortcut list has a switch that turns single-key shortcuts off. Letter shortcuts also work while a Korean or other non-Latin input method is active. Select a summary count such as `Layout issues` to list only the checks that have that kind of issue. The report follows the system color theme and has a manual toggle. The URL hash keeps the selected check and tab, so a copied address opens the same check. The report also works on a phone-sized screen with touch input.

### Find the cause of a failed check

Select `Failed`, then open `Issues`. In the demo, the mobile pricing page extends to 532 pixels on a 375-pixel viewport. The layout panel identifies the wide banner. The same page has a broken badge image and a request to `/api/plans` that changed from HTTP 200 to 500.

![The Issues tab lists the wide banner, broken image, console messages and API status change for the mobile pricing page.](docs/assets/report-regressions.png)

Use `Layout` or `Console` to separate new issues from ones the base page already had. The `Network` tab also shows endpoint and response key changes. When a tab has focus, use the left and right arrow keys to switch tabs. Home and End select the first and last tabs.

### Choose an output

| Output                                     | What you get                                                                                                                                          |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `report.html`                              | A self-contained viewer. Open this file offline after a comparison.                                                                                   |
| `report.json`                              | The full comparison, with embedded screenshot data.                                                                                                   |
| `images/`                                  | PNG files for each route and viewport. Inspect saves one image. Compare saves base, head and diff images.                                             |
| `--json`                                   | One JSON object on stdout with check results or an error. Image paths replace embedded screenshot data. `nextSteps` lists what to do with the result. |
| `--markdown-out .ui-review-kit/summary.md` | A comparison summary and a table of route checks for a pull request.                                                                                  |

A script or an AI agent can read the `--json` object without opening any image. `nextSteps` says what to do first, and each check explains itself in `visual.summary`:

```json
{
  "ok": false,
  "exitCode": 1,
  "nextSteps": [
    "Fix the failing check first: /pricing [mobile]. Each check lists its cause under layout, console and network.regressions.",
    "Review the visual change: /pricing [mobile]. Read visual.summary, then open visual.images.diff or call the MCP tool get_visual_diff with kind \"overlay\". Add \"region\" to zoom into one entry of visual.regions.",
    "Run the same command again after the fix. Exit code 0 means the policy passed."
  ]
}
```

The example shows three of the fields. The object also holds the summary counts, the report paths and one `checks` entry per route and viewport.

Inspect writes screenshots and an image index. Use `--out` to keep separate runs in different directories. A new run removes the PNGs that its previous run wrote for checks that no longer exist. It leaves every other file in `images/` alone. Review page content and console messages before you share a report.

### Decide what fails CI

| Exit code | Meaning                                 | Next step                                                                                            |
| --------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `0`       | The run met the selected policy.        | Check visual changes if the task affects appearance.                                                 |
| `1`       | The run completed and broke the policy. | Read the results, fix the affected route and repeat the check.                                       |
| `2`       | The CLI could not complete the run.     | Read `error.code`, `error.message` and `error.hint` in JSON mode. Discard results from earlier runs. |

The default policy, `--fail-on regressions`, fails on new layout issues, counted console errors or network regressions. Inspect evaluates the current page on its own. Compare also accepts `--fail-on visual`, which adds pixel changes to those failure conditions. With `--fail-on none`, a completed run exits 0 even when the report shows failures. Execution errors still exit 2.

The report badge describes the checks. The Failed filter follows the policy for that run. For example, a visual change alone produces WARN. With `--fail-on visual`, that check appears under Failed and the CLI exits 1. The Issues tab counts all listed changes, even warnings that pass the policy.

Give each viewport size a unique name. If two sizes share a name, the first size wins and the CLI writes a warning to stderr.

## Compare your working tree with Git

Run this command in a Vite project whose `dev` script accepts `--host` and `--port`. Git must be able to resolve `main` locally.

```bash
pnpm dlx ui-review-kit \
  --base-ref main \
  --serve-cmd "pnpm dev --host 127.0.0.1 --port {port} --strictPort" \
  --routes /pricing --no-open --json
```

The CLI checks out the reference commit in a temporary worktree. It runs the same command there and in your current directory, so the head server sees uncommitted changes. Each server gets its own `PORT` and `{port}` value. The CLI stops the servers and removes the worktree after comparison.

By default the base worktree links to existing `node_modules` directories at the repository root and in the current package. If the dependency versions differ, pass `--base-setup-cmd "pnpm install --frozen-lockfile"`. This runs in the base package before either server starts. Only run setup and server commands you trust.

The readiness check accepts HTTP 200 through 499. A 404 can therefore count as ready. Set `--ready-path /health` to choose another path. The default `--ready-timeout` is 30000 ms. Setup has a separate limit of four times that timeout or 120 seconds, whichever is longer.

## Configure repeat runs

Save this example as `ui-review-kit.config.json` in your working directory. Run `pnpm dlx ui-review-kit` to use it, or add `--routes /pricing --no-crawl` to check one route.

```json
{
  "$schema": "https://raw.githubusercontent.com/chaeho95/ui-review-kit/main/packages/cli/ui-review-kit.schema.json",
  "base": "http://127.0.0.1:4173",
  "head": "http://127.0.0.1:4174",
  "routes": ["/", "/pricing"],
  "viewports": ["desktop", "mobile", "tablet:768x1024"],
  "mask": [".timestamp"],
  "out": ".ui-review-kit",
  "markdownOut": ".ui-review-kit/summary.md",
  "failOn": "regressions",
  "open": false
}
```

CLI flags override file values. The CLI uses its defaults for options you omit. Paths for `out`, `markdownOut` and `storageState` in the file resolve relative to that file. CLI paths resolve from the working directory.

Set `visualMinRegionPixels` in the file to change the size at which one dense changed region counts as a visual change. The default is 100. Use 0 to count visual changes by `diffRatio` alone. The `--visual-min-region-pixels` flag and the MCP comparison tools take the same value. Set `scrollPage` to `true` to scroll each page before the capture; `--scroll-page` and the MCP check tools take the same option.

Use `baseRef` and `serveCmd` in place of `base` and `head` for a Git comparison. Combining the two modes in one file gives exit code 2. Inspect still requires a target URL.

### CLI reference

| Option                                  | Behavior                                                                                                                                             |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inspect`, `--url`                      | Pass one target after `inspect` or supply it with `--url`.                                                                                           |
| `--base`, `--head`                      | Compare two HTTP or HTTPS servers.                                                                                                                   |
| `--base-ref`, `--serve-cmd`             | Compare a branch, tag or commit with the working tree.                                                                                               |
| `--base-setup-cmd`                      | Prepare the temporary checkout before startup.                                                                                                       |
| `--ready-path`, `--ready-timeout`       | Poll `/` for up to 30000 ms by default.                                                                                                              |
| `--routes`                              | Comma-separated paths. The default is `/`.                                                                                                           |
| `--crawl`, `--no-crawl`, `--max-routes` | Discover links from the target or head page. The default is off. The default cap is 10 routes.                                                       |
| `--scroll-page`, `--no-scroll-page`     | Scroll each page to the bottom before the capture so content that loads on scroll is included. The default is off.                                   |
| `--viewports`                           | Use `desktop` (1440x900), `mobile` (375x812), a size such as `1280x800` or a named size such as `tablet:768x1024`. Both presets run by default.      |
| `--mask`                                | Cover comma-separated CSS selectors in screenshots. Layout checks still see those elements.                                                          |
| `--storage-state`                       | Load a Playwright storage state file for a signed-in session.                                                                                        |
| `--header`                              | Send an extra header on each request. Repeat for more headers, for example `--header "X-Preview:staging"`.                                           |
| `--concurrency`                         | Run up to two route and viewport checks at once by default. Reduce this to 1 for large pages.                                                        |
| `--visual-min-region-pixels`            | Set the size at which one dense changed region counts as a visual change. The default is 100. Use 0 to count by `diffRatio` alone. Comparisons only. |
| `--timeout`                             | Allow 15000 ms per navigation and per screenshot by default.                                                                                         |
| `--out`, `--markdown-out`               | Set the output directory and optional Markdown file. The default directory is `.ui-review-kit`.                                                      |
| `--fail-on`                             | Choose `regressions`, `none` or, for comparisons, `visual`.                                                                                          |
| `--open`, `--no-open`                   | Control whether the browser opens the comparison. The default is on in a local interactive terminal and off in CI.                                   |
| `--config`, `-c`, `--no-config`         | Select a JSON file or skip automatic config discovery.                                                                                               |
| `--json`                                | Print a compact summary or error on stdout.                                                                                                          |
| `--help`, `-h`, `--version`, `-v`       | Show usage or the CLI and schema versions.                                                                                                           |

Keep credentials out of URLs. Store authentication files outside version control and use a test account. Screenshots can include whatever that account sees.

## Compare screens by sign-in state

Review each route with one role at a time. For example, a guest might see a sign-in screen, a member might see an access notice and an administrator might see a dashboard. Use your project's rules to decide which result is correct. Choose a visible landmark for each expected screen.

```bash
pnpm exec ui-review-kit inspect http://127.0.0.1:4174 --no-config \
  --routes /workspace --viewports mobile --out .ui-review-kit/guest/first --json

pnpm exec ui-review-kit --base http://127.0.0.1:4173 --head http://127.0.0.1:4174 \
  --no-config --routes /workspace --viewports mobile,desktop \
  --storage-state "$MEMBER_STATE_FILE" --out .ui-review-kit/member/first --no-open --json
```

Set `MEMBER_STATE_FILE` to the path of an approved Playwright test state outside version control. A comparison uses one state for both builds. If each environment needs its own state, inspect them separately. Keep role-specific reports private.

Check `captureWarnings` and the screenshot even when the policy passes. The source build from `main` flags a main document that returns HTTP 401 or 403 and a change of origin or path. It ignores query strings, fragments and a trailing slash in this check. Two identical sign-in screens can pass a comparison. A warning alone does not change the exit code.

## What the checks measure

### Screenshots

Chromium captures the full page at a device scale factor of 1 with the light color scheme. Before the capture, the collector does the following:

- It waits up to three seconds for network idle and for web fonts.
- It loads lazy images and waits up to three seconds for them to decode.
- It jumps animations and transitions to their end state and hides the text caret.
- It pauses each video on its first frame.

Content that a script adds when the page scrolls is missing by default. Add `--scroll-page` to scroll each page to the bottom and back before the capture. The option is off by default because it makes a page that scrolls without end longer. The collector stops after 60 screens and says so in a warning.

In the source build from `main`, a failed second capture leaves the first screenshot available and adds a stability warning. That build also reports incomplete link discovery and unreadable JSON objects in `captureWarnings`. These warnings do not change the exit policy.

The collector takes a second capture 250 ms after the first one. If the two differ, the check lists a warning with the position of the moving content, for example an animated image or a canvas drawing. Cover that area with `--mask`, because it differs in every comparison.

A check lists these warnings under `captureWarnings`:

| Warning                                          | Meaning                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------ |
| `Inner scroll container ... holds Npx`           | The content scrolls inside a container, and only the visible part is captured. |
| `Content changed between two captures ...`       | Something in that rectangle still moves. Mask it.                              |
| `The page changed size between two captures ...` | The page is still loading or moving.                                           |
| `Scrolling stopped after 60 screens ...`         | The page extends past the scroll limit. Check for missing content below it.    |

A warning that only one side raised starts with `Head only:` or `Base only:`. The terminal summary, the Markdown summary and the report show the same warnings.

A page with a web font request that never completes, or a script that never yields, stops the run with a `Failed to capture` error that names the page. Fonts and text rendering differ between operating systems, so capture base and head on the same machine.

Each check carries `visual.summary`, a plain sentence such as `1 region changed: 10,000 px at x=600, y=4000, 100x100.` The terminal summary, the Markdown summary, the `--json` output, MCP results and the Visual tab all show that sentence, so a person and an agent read the same explanation.

The base and head images are saved at their own sizes. The diff image covers the shared canvas, which is the larger width and the larger height. Pixelmatch compares only the area both screenshots cover, with a threshold of `0.1`, and excludes pixels it identifies as anti-aliased. Every pixel outside that area counts as changed. Compare `overlapDiffRatio` with `paddingDiffPixels` to tell whether the shared area changed or the page grew.

The CLI counts a visual change when `diffRatio` exceeds `0.001` (0.1%), or when one dense changed region or the size change covers at least 100 pixels. The second rule catches a broken button on a very tall page. `visual.changeReasons` names the rule that applied: `ratio`, `region` or `size`. A region is dense where a 16-pixel tile holds at least six changed pixels, so stray pixels spread thinly over a large area do not count. `visual.regions` lists up to 50 changed regions in canvas pixels. When most of the difference comes from content that moved up or down, `visual.verticalShift` reports where the moved content starts, the offset, and how little differs after realignment. The columns under a `--mask` rectangle are left out of that match, so a masked element does not hide the move.

A `--mask` selector hides its elements with a gray box in both screenshots. The comparison ignores the masked rectangles of both sides, so an element that exists on only one side does not count as a change. A selector that is not valid CSS stops the run with an error. `visual.ignoredPixels` reports how many pixels the masks excluded. Masked pixels are left out of `diffRatio` and `overlapDiffRatio`, so a large mask does not dilute a change in the rest of the page.

### Layout and console

A page overflows when the document scroll width exceeds the viewport width. The collector reports up to ten offending selectors. It flags a completed image with zero natural width as broken.

Console comparisons use normalized message fingerprints. New errors, uncaught page exceptions and hydration warnings count toward failure. A warning that becomes an error counts as a new error. Ordinary warnings remain available in the report.

### Requests and routes

The collector groups fetch and XHR responses by method and pathname. A status change from below 400 to 400 or above counts as a regression. JSON comparisons cover top-level object keys. They skip nested fields and top-level arrays. The collector waits up to three seconds per JSON body for those keys. It compares keys only when every response in the group on both sides yields a JSON object. An empty object has zero keys. If a body takes longer, the collector skips the key comparison for that group and still compares HTTP status codes.

The crawler follows rendered links on the same origin, removes queries and fragments, and skips common static assets. List routes explicitly when a page requires a button click or form submission to reach it.

## Review with an agent

Ask the agent to check one route and show the evidence before it changes the app.

> Compare the two running builds at http://127.0.0.1:4173 and http://127.0.0.1:4174 on /pricing at mobile width. Read the capture warnings. Show me the changed region and the report path. After a fix, repeat the same check and list any remaining differences.

For a CLI agent, add `--json --no-open` to a comparison. Keep stdout even when the process exits 1. For an MCP client, read `ok` and `checks` in the first text block. The [version table](#choose-a-version) lists the additional fields in the source build. A tool error has `isError` and a recovery hint. A completed check can fail its policy without a tool error.

Give the reviewer `reportHtmlPath` for a comparison or `screenshotPath` for an inspection. Pass the output directory, route and viewport from that run to `get_visual_diff`. For a size change use `"region": "size"`. Use a numeric region only when it appears in `visual.regions`. Confirm intentional changes with the reviewer. Save each run in a separate directory if you need both reports.

### Install the agent guide from source

The npm 0.4.0 package ships the MCP server. To add the optional [agent guide](https://github.com/chaeho95/ui-review-kit/blob/main/SKILL.md) and its source helper, start in your app's root and use a separate checkout of this repository. These POSIX shell commands assume the checkout is a sibling folder named `ui-review-kit`. Review the files before you copy them.

```bash
guide=../ui-review-kit
mkdir -p .agents/skills/ui-review-kit/scripts
cp -i "$guide/SKILL.md" .agents/skills/ui-review-kit/
cp -i "$guide/scripts/design-evidence.mjs" .agents/skills/ui-review-kit/scripts/
```

Antigravity CLI and the desktop app can read this [workspace skill](https://antigravity.google/docs/skills/). If you built the package from `main`, you can use its `dist/skills/ui-review-kit` directory as the guide source instead. To use the MCP tools alone, skip this step.

### Check design tokens and shared components

Give the agent access to the matching source checkout and the running app. The [agent guide](https://github.com/chaeho95/ui-review-kit/blob/main/SKILL.md#check-design-tokens-and-shared-components) explains how to trace styles and imports, then verify their effect in the browser. The CLI and MCP tools capture runtime evidence. The agent checks project conventions in the source.

In a trusted Git checkout, the agent can run the source helper to collect CSS custom property definitions and references, plus static JSX imports and uses with file and line numbers. It compares the working tree with HEAD by default. Pass the review base for committed changes. For example, after you install the workspace skill, run this command from your project root.

```bash
node .agents/skills/ui-review-kit/scripts/design-evidence.mjs "$(git merge-base origin/main HEAD)"
```

The helper prints JSON to stdout and reads the project's installed TypeScript parser for JSX. It lists skipped files and dynamic imports under `unverified`. Check aliases, wrappers and computed styles before you decide whether two controls share an implementation.

> Review the pricing page on mobile and desktop. Trace the plan cards' colors and spacing to theme tokens. Check whether the upgrade button uses the shared button component. For each finding, show the rule, file and line, screenshot and report path. List any states you could not check. After a fix, repeat the comparison and flag any visible differences.

## Connect an MCP client

For a project installation, run `pnpm add -D ui-review-kit` and install Chromium before the first check. From the project root, register one local stdio server in your chosen client.

```bash
# Antigravity CLI
agy mcp add ui-review-kit "$(node -p 'process.execPath')" "$(node -p "require('node:path').resolve('node_modules/ui-review-kit/dist/index.js')")" mcp
agy mcp list

# Codex CLI
codex mcp add ui-review-kit -- pnpm exec ui-review-kit mcp

# Claude Code
claude mcp add ui-review-kit -- pnpm exec ui-review-kit mcp
```

In Antigravity CLI, check that `agy mcp list` shows `ui-review-kit` as enabled. Start a new session and ask the agent to run `inspect_url` against your local server. Ask for the route, viewport, capture warnings and screenshot path. This first check confirms the agent can reach Chromium and read the result.

For a desktop client that launches outside the project, use absolute paths. Run `node -p "process.execPath"` and `node -p "require('node:path').resolve('node_modules/ui-review-kit/dist/index.js')"` in the project root. Use the first path as `command` and the second as the first argument, followed by `"mcp"`. Set an absolute `out` and pass the repository path as `cwd` to `compare_git_ref`. Check that the client lists the four tools below.

If your client can launch pnpm and you want the published CLI, use this `mcpServers` configuration. The server reserves stdout for JSON-RPC and sends diagnostics to stderr.

```json
{
  "mcpServers": {
    "ui-review-kit": {
      "command": "pnpm",
      "args": ["dlx", "ui-review-kit", "mcp"]
    }
  }
}
```

| Tool              | When to call it                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| `inspect_url`     | Check one `url` and read the screenshot paths.                                                     |
| `compare_urls`    | Compare `baseUrl` with `headUrl` and save both reports.                                            |
| `compare_git_ref` | Run `serveCmd` in two checkouts. The default `baseRef` is `main`.                                  |
| `get_visual_diff` | Fetch one saved PNG as an image block. Use the same `out`, `route` and viewport name as the check. |

For example, after a mobile comparison, call `get_visual_diff` with `{"route":"/pricing","viewport":"mobile","kind":"diff","out":".ui-review-kit"}`. The other image kinds are `base`, `head`, `overlay` and `inspect`. The `diff` image is a transparent mask, so prefer `overlay` to see where the change is: it draws the changed pixels and a box around each region on a faded head screenshot. Add `"region":0` to crop any comparison image to one changed region at full resolution, or `"region":"size"` to crop to the area that only one screenshot covers after the page grew or shrank. The response metadata lists the regions and that area. For `tablet:768x1024`, request `tablet`. The check tools return JSON text without embedded screenshots. Keep the JSON indexes in the images directory with the PNGs. Each index maps the latest run of its kind to its image files.

Read the [agent guide](https://github.com/chaeho95/ui-review-kit/blob/main/SKILL.md) for the repair loop and error codes.

## Add a GitHub Actions step

Add this step to a job after both servers respond on the runner. The example uses the published `v0.4` action and leaves PR comments off.

```yaml
- uses: chaeho95/ui-review-kit@v0.4
  with:
    base-url: http://127.0.0.1:4173
    head-url: http://127.0.0.1:4174
    routes: /,/pricing
    fail-on: regressions
    comment: 'false'
```

The action appends a job summary and uploads the reports, Markdown and PNGs by default. Set `upload-artifact: 'false'` to skip the upload. For a sticky PR comment, set `comment: 'true'` and grant the job `pull-requests: write`. A fork may have a read-only token. A 403 on the comment produces a warning and preserves the CLI exit code.

The [action definition](https://github.com/chaeho95/ui-review-kit/blob/main/action.yml) lists all inputs and outputs on `main`. The action revision and the CLI package version are separate. Set `version` to choose a published CLI or `cli-path` to test a local build.

## Upgrade from 0.3

Version 0.4 counts a dense region or a size change of at least 100 pixels as a visual change. With `--fail-on visual`, a small change on a tall page can now exit 1. Set `--visual-min-region-pixels 0` to use the ratio rule alone. The ratio excludes masked pixels.

Base and head PNGs now keep their original dimensions. Use the diff image dimensions for the comparison canvas. Each page gets a second capture to detect movement, so allow extra time in CI.

## Run the repository demo

Use Node.js 22 and pnpm 12.11.2 to build the repository. Start in a directory where you keep your projects.

```bash
git clone https://github.com/chaeho95/ui-review-kit.git
cd ui-review-kit
pnpm install --frozen-lockfile
pnpm --filter ui-review-kit exec playwright install chromium
pnpm run build
pnpm run test:e2e
```

The smoke test starts both demo variants and removes its temporary reports on exit. To keep a report, start the two servers in separate POSIX terminals at the repository root.

```bash
VITE_DEMO_VARIANT=base pnpm --filter @ui-review-kit/demo-app dev --host 127.0.0.1 --port 4173 --strictPort --bypass-lock
```

```bash
VITE_DEMO_VARIANT=head pnpm --filter @ui-review-kit/demo-app dev --host 127.0.0.1 --port 4174 --strictPort --bypass-lock
```

Run this command in a third terminal. The demo intentionally fails the comparison on `/pricing`, so expect exit code 1 and four checks. Stop each server with Ctrl+C when you finish.

```bash
node packages/cli/dist/index.js --base http://127.0.0.1:4173 --head http://127.0.0.1:4174 --routes /,/pricing --no-open
```

## Contribute

Start with the [development guidelines](https://github.com/chaeho95/ui-review-kit/blob/main/AGENTS.md). Fork the repository, create a branch for one change and add a regression test for a bug fix. Use the [pull request template](https://github.com/chaeho95/ui-review-kit/blob/main/.github/pull_request_template.md) to explain what changed, how you tested it and which cases remain unverified.

Run these checks from the repository root after you install dependencies and Chromium.

```bash
pnpm peers check
pnpm run check
pnpm run build
pnpm run test:e2e
pnpm --filter ui-review-kit pack --dry-run
```

To [report a bug](https://github.com/chaeho95/ui-review-kit/issues/new), include the CLI version, operating system, Node.js version, a minimal reproduction and the expected and actual results. Replace private URLs and account data with test values. Keep authentication files, headers and private screenshots out of public issues. Review reports before you attach them.

## License

[MIT](https://github.com/chaeho95/ui-review-kit/blob/main/LICENSE)

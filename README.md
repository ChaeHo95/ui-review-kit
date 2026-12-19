# ui-review-kit

Run a page in Chromium or compare two builds. See which routes gained a layout problem, a console error or a failed API request, then open the screenshots in one offline HTML file.

## Run your first check

Use Node.js 20 or later. Install Chromium once, start your app, then point `inspect` at its HTTP or HTTPS address. This example assumes the app listens on port 3000.

```bash
pnpm dlx playwright install chromium
pnpm dlx ui-review-kit inspect http://127.0.0.1:3000 --routes /,/pricing
```

Each route runs at desktop and mobile widths. Inspect saves screenshots in `.ui-review-kit/images/` and prints a summary. Add `--json` to read the results in a script.

For a project dependency, run `pnpm add -D ui-review-kit` and use `pnpm exec urk` in place of `pnpm dlx ui-review-kit`. Both command names, `urk` and `ui-review-kit`, start the same CLI.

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

Open `.ui-review-kit/report.html`. Select a route and viewport, then drag the divider or use the arrow keys to compare the two screenshots. Choose `Pixel diff` to see which pixels changed. The screenshots below show the demo in version 0.3.1.

![The Visual tab compares the demo home page before and after a change to the hero section.](docs/assets/report-visual-slider.png)

### Find the cause of a failed check

Select `Failed`, then open `Issues`. In the demo, the mobile pricing page extends to 532 pixels on a 375-pixel viewport. The layout panel identifies the wide banner. The same page has a broken badge image and a request to `/api/plans` that changed from HTTP 200 to 500.

![The Issues tab lists the wide banner, broken image, console messages and API status change for the mobile pricing page.](docs/assets/report-regressions.png)

Use `Layout` or `Console` to separate new issues from ones the base page already had. The `Network` tab also shows endpoint and response key changes. When a tab has focus, use the left and right arrow keys to switch tabs. Home and End select the first and last tabs.

### Choose an output

| Output                                     | What you get                                                                                              |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `report.html`                              | A self-contained viewer. Share this file alone for offline review.                                        |
| `report.json`                              | The full comparison, with embedded screenshot data.                                                       |
| `images/`                                  | PNG files for each route and viewport. Inspect saves one image. Compare saves base, head and diff images. |
| `--json`                                   | One JSON object on stdout with check results or an error. Image paths replace embedded screenshot data.   |
| `--markdown-out .ui-review-kit/summary.md` | A comparison summary and a table of route checks for a pull request.                                      |

Inspect writes PNGs only. Use `--out` to keep separate runs in different directories. Review page content and console messages before you share a report.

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
  "$schema": "https://raw.githubusercontent.com/ChaeHo95/ui-review-kit/main/packages/cli/ui-review-kit.schema.json",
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

Use `baseRef` and `serveCmd` in place of `base` and `head` for a Git comparison. Combining the two modes in one file gives exit code 2. Inspect still requires a target URL.

### CLI reference

| Option                                  | Behavior                                                                                                                                        |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `inspect`, `--url`                      | Pass one target after `inspect` or supply it with `--url`.                                                                                      |
| `--base`, `--head`                      | Compare two HTTP or HTTPS servers.                                                                                                              |
| `--base-ref`, `--serve-cmd`             | Compare a branch, tag or commit with the working tree.                                                                                          |
| `--base-setup-cmd`                      | Prepare the temporary checkout before startup.                                                                                                  |
| `--ready-path`, `--ready-timeout`       | Poll `/` for up to 30000 ms by default.                                                                                                         |
| `--routes`                              | Comma-separated paths. The default is `/`.                                                                                                      |
| `--crawl`, `--no-crawl`, `--max-routes` | Discover links from the target or head page. The default is off. The default cap is 10 routes.                                                  |
| `--viewports`                           | Use `desktop` (1440x900), `mobile` (375x812), a size such as `1280x800` or a named size such as `tablet:768x1024`. Both presets run by default. |
| `--mask`                                | Cover comma-separated CSS selectors in screenshots. Layout checks still see those elements.                                                     |
| `--storage-state`                       | Load a Playwright storage state file for a signed-in session.                                                                                   |
| `--header`                              | Send an extra header on each request. Repeat for more headers, for example `--header "X-Preview:staging"`.                                      |
| `--concurrency`                         | Run up to two route and viewport checks at once by default. Reduce this to 1 for large pages.                                                   |
| `--timeout`                             | Allow 15000 ms per navigation by default.                                                                                                       |
| `--out`, `--markdown-out`               | Set the output directory and optional Markdown file. The default directory is `.ui-review-kit`.                                                 |
| `--fail-on`                             | Choose `regressions`, `none` or, for comparisons, `visual`.                                                                                     |
| `--open`, `--no-open`                   | Control whether the browser opens the comparison. The default is on in a local interactive terminal and off in CI.                              |
| `--config`, `-c`, `--no-config`         | Select a JSON file or skip automatic config discovery.                                                                                          |
| `--json`                                | Print a compact summary or error on stdout.                                                                                                     |
| `--help`, `-h`, `--version`, `-v`       | Show usage or the CLI and schema versions.                                                                                                      |

Keep credentials out of URLs. Store authentication files outside version control and use a test account. Screenshots can include whatever that account sees.

## What the checks measure

### Screenshots

Chromium captures the full page after the collector disables CSS animations, transitions and text carets. The collector waits up to three seconds for network idle and up to 1.5 seconds for pending images. A slow widget can still change after capture.

The comparison pads different image sizes to a shared canvas. Pixelmatch uses a threshold of `0.1` and excludes pixels it identifies as anti-aliased. The CLI counts a visual change when `diffRatio` exceeds `0.001` (0.1%). Compare `overlapDiffRatio` with `paddingDiffPixels` to tell whether the shared area changed or the page grew.

### Layout and console

A page overflows when the document scroll width exceeds the viewport width. The collector reports up to ten offending selectors. It flags a completed image with zero natural width as broken.

Console comparisons use normalized message fingerprints. New errors, uncaught page exceptions and hydration warnings count toward failure. A warning that becomes an error counts as a new error. Ordinary warnings remain available in the report.

### Requests and routes

The collector groups fetch and XHR responses by method and pathname. A status change from below 400 to 400 or above counts as a regression. JSON comparisons cover top-level object keys. They skip nested fields and top-level arrays. The collector waits up to three seconds per JSON body for those keys. It keeps the HTTP status if the body takes longer.

The crawler follows rendered links on the same origin, removes queries and fragments, and skips common static assets. List routes explicitly when a page requires a button click or form submission to reach it.

## Connect an MCP client

Use this configuration in a client that supports `mcpServers` and stdio. The server reserves stdout for JSON-RPC and sends diagnostics to stderr.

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

For example, after a mobile comparison, call `get_visual_diff` with `{"route":"/pricing","viewport":"mobile","kind":"diff","out":".ui-review-kit"}`. The other image kinds are `base`, `head` and `inspect`. For `tablet:768x1024`, request `tablet`. The check tools return JSON text without embedded screenshots. Keep the JSON indexes in the images directory with the PNGs. Each index maps the latest run of its kind to its image files.

Read the [agent guide](https://github.com/ChaeHo95/ui-review-kit/blob/main/SKILL.md) for the repair loop and error codes.

## Add a GitHub Actions step

Add this step to a job after both servers respond on the runner. The example uses the published `v0.3` action and leaves PR comments off.

```yaml
- uses: ChaeHo95/ui-review-kit@v0.3
  with:
    base-url: http://127.0.0.1:4173
    head-url: http://127.0.0.1:4174
    routes: /,/pricing
    fail-on: regressions
    comment: 'false'
```

The action appends a job summary and uploads the reports, Markdown and PNGs by default. Set `upload-artifact: 'false'` to skip the upload. For a sticky PR comment, set `comment: 'true'` and grant the job `pull-requests: write`. A fork may have a read-only token. A 403 on the comment produces a warning and preserves the CLI exit code.

The [action definition](https://github.com/ChaeHo95/ui-review-kit/blob/main/action.yml) lists all inputs and outputs on `main`. The action revision and the CLI package version are separate. Set `version` to choose a published CLI or `cli-path` to test a local build.

## Run the repository demo

Use Node.js 22 and pnpm 12.11.2 in this checkout.

```bash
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

For local verification, run `pnpm peers check` and `pnpm run check`. After the build, run `node --test scripts/action.test.mjs` and `pnpm --filter ui-review-kit pack --dry-run`.

## License

MIT

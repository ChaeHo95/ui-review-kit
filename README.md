# ui-review-kit

[![npm version](https://img.shields.io/npm/v/ui-review-kit)](https://www.npmjs.com/package/ui-review-kit)

`ui-review-kit` checks frontend apps in Playwright Chromium for visual diffs, layout regressions, console errors, hydration warnings, and network failures. It inspects a single running URL, compares two running URLs, or checks out a base git ref in a temporary worktree to compare your working tree automatically.

Compare runs write `report.html`, `report.json`, and PNG diffs under `<out>/images/`. One file opens offline in any browser.

![Visual before and after comparison slider in ui-review-kit report](docs/assets/report-visual-slider.png)

![Layout, console, and network regression view in ui-review-kit report](docs/assets/report-regressions.png)

## Quick start

You need Node 20+ and Playwright Chromium.

Install Playwright Chromium once if it is missing on your machine:

```bash
npx playwright install chromium
# or with pnpm:
pnpm dlx playwright install chromium
```

The short alias `urk` runs the same CLI binary.

### Inspect a single running URL

Run `inspect` against your local dev server during development. No base server is required.

```bash
npx ui-review-kit inspect http://127.0.0.1:3000 --routes /,/pricing
```

With `pnpm`:

```bash
pnpm dlx ui-review-kit inspect http://127.0.0.1:3000 --routes /,/pricing
```

`inspect` checks horizontal overflow, broken images, console and hydration errors, and HTTP `>= 400` requests, and saves PNG screenshots under `<out>/images/`.

### Auto-compare against a base git ref

Use `--base-ref` and `--serve-cmd` to compare a git branch, tag, or commit against your current working tree without starting two servers manually:

```bash
npx ui-review-kit \
  --base-ref main \
  --serve-cmd "npm run dev -- --port {port}" \
  --crawl \
  --max-routes 10
```

`ui-review-kit` creates a temporary `git worktree` for the base ref, allocates two free local ports, injects both `PORT` and `{port}`, waits for HTTP 2xx to 4xx responses on `--ready-path` (default `/`) up to `--ready-timeout` (default `30000` ms), runs the comparison, and tears down both server process trees and the temporary worktree on completion, error, or `SIGINT`/`SIGTERM`.

If the base ref needs its own install or build step before serving, pass `--base-setup-cmd`:

```bash
npx ui-review-kit \
  --base-ref main \
  --base-setup-cmd "pnpm install --prefer-offline" \
  --serve-cmd "pnpm dev --port {port}" \
  --ready-path /health \
  --ready-timeout 45000
```

When `--base-setup-cmd` is omitted, `ui-review-kit` symlinks `node_modules` from the current repository into the temporary worktree when present.

### Compare two running URLs

When `base` and `head` servers are already running, pass both URLs directly:

```bash
npx ui-review-kit \
  --base http://127.0.0.1:4173 \
  --head http://127.0.0.1:4174 \
  --routes /,/pricing
```

### Real-world web app options

You can mask dynamic regions, send authentication state or preview headers, test custom viewports, discover routes automatically, and run checks in parallel:

```bash
npx ui-review-kit \
  --base http://127.0.0.1:4173 \
  --head http://127.0.0.1:4174 \
  --crawl \
  --max-routes 10 \
  --viewports desktop,mobile,1280x800,tablet:768x1024 \
  --mask ".timestamp,.ad-banner" \
  --storage-state ./auth.json \
  --header "x-vercel-protection-bypass:token" \
  --concurrency 4
```

- `--mask` masks matching CSS selectors during screenshot capture so clocks, tickers, and ads do not trigger pixel noise.
- `--storage-state` loads a Playwright `storageState` JSON file for logged-in pages.
- `--header` is repeatable and passes extra HTTP headers on every request. Sensitive header values (`Authorization`, `Cookie`, and custom tokens) are never written to `report.json`, `report.html`, `--json`, or MCP responses.
- `--viewports` accepts `desktop` (`1440x900`), `mobile` (`375x812`), `WxH` (`1280x800`), and `name:WxH` (`tablet:768x1024`).
- `--concurrency` runs up to `n` checks in parallel (default `2`) in deterministic `(route, viewport)` order.
- `--crawl` collects same-origin `<a href>` links starting from `--routes` (default `/`), strips queries and hashes, skips static assets (`.png`, `.jpg`, `.svg`, `.pdf`, `.zip`, `.css`, `.js`) and non-HTTP schemes (`mailto:`, `tel:`, `javascript:`), and stops at `--max-routes` (default `10`).

To run the fixture app in this repository:

```bash
pnpm install
pnpm run build
pnpm run test:e2e
```

## MCP server for AI coding agents

`ui-review-kit mcp` runs a stdio Model Context Protocol server. Diagnostic logs go to `stderr` so `stdout` carries JSON-RPC frames only.

Register the server in your MCP client config:

```json
{
  "mcpServers": {
    "ui-review-kit": {
      "command": "npx",
      "args": ["-y", "ui-review-kit", "mcp"]
    }
  }
}
```

Four tools are exposed:

- `inspect_url`: inspects one running URL and returns base64-free JSON evidence plus saved screenshot paths.
- `compare_urls`: compares `baseUrl` and `headUrl`, writes `report.html`, `report.json`, and `<out>/images/*.png`, and returns base64-free JSON evidence.
- `compare_git_ref`: checks out `baseRef` (default `"main"`) in a temporary worktree, starts base and head servers with `serveCmd`, writes reports and PNGs, cleans up servers and worktree, and returns base64-free JSON evidence.
- `get_visual_diff`: reads a single saved PNG (`inspect`, `base`, `head`, or `diff`) from `<out>/images/` and returns an MCP image block plus file metadata. Path traversal and symlink escapes outside `<out>/images/` are rejected.

Tool errors return `isError: true` with `{ code, message, hint }` (`BROWSER_MISSING`, `NAVIGATION_FAILED`, `SERVER_START_FAILED`, `CONFIG_ERROR`, `INVALID_ARGS`, `RUNTIME_ERROR`) so agents can recover without restarting the server.

Coding agents can also run the CLI directly with `--no-open --json`. See `SKILL.md` at the repository root for the full agent verification loop.

## Configuration file

`ui-review-kit` loads `./ui-review-kit.config.json` automatically when the file exists.

```json
{
  "$schema": "https://raw.githubusercontent.com/ChaeHo95/ui-review-kit/main/packages/cli/ui-review-kit.schema.json",
  "base": "http://127.0.0.1:4173",
  "head": "http://127.0.0.1:4174",
  "routes": ["/", "/pricing"],
  "crawl": false,
  "maxRoutes": 10,
  "viewports": ["desktop", "mobile"],
  "out": ".ui-review-kit",
  "markdownOut": ".ui-review-kit/summary.md",
  "failOn": "regressions",
  "timeout": 15000,
  "concurrency": 2,
  "open": false
}
```

For local branch auto-compare, replace `base` and `head` with `baseRef` and `serveCmd` (plus optional `baseSetupCmd`, `readyPath`, and `readyTimeout`). Setting `baseRef` together with `base` or `head` in the same file exits with code `2`.

Precedence follows `CLI flags > config file > built-in defaults`. Relative `out`, `markdownOut`, and `storageState` paths in a config file resolve from the config file directory. Pass `--config <path>` (`-c <path>`) to load a custom file, or `--no-config` to ignore `./ui-review-kit.config.json`.

## GitHub Actions

Use `ChaeHo95/ui-review-kit@v0.3` in pull request workflows to run the comparison, append a Markdown summary to the job summary, upload `report.html`, `report.json`, `summary.md`, and `images/` as an artifact, and post or update a sticky pull request comment:

```yaml
name: UI review

on:
  pull_request:

permissions:
  contents: read
  pull-requests: write

jobs:
  ui-review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22

      # Start your base and head servers before running ui-review-kit.
      - uses: ChaeHo95/ui-review-kit@v0.3
        with:
          base-url: http://127.0.0.1:4173
          head-url: http://127.0.0.1:4174
          routes: /,/pricing
          fail-on: regressions
```

Optional action inputs include `crawl`, `max-routes`, `viewports`, `mask`, `storage-state`, `concurrency`, `config`, `timeout`, `out`, `comment`, `upload-artifact`, and `artifact-name`. You can also generate the same Markdown summary locally with `--markdown-out <path>`. If a fork pull request lacks comment permissions (HTTP 403), the action logs a warning and preserves the original CLI exit code.

## What ui-review-kit checks

Each route and viewport pair runs in headless Chromium inside isolated browser contexts.

### Visual diff

The collector turns off CSS animations, transitions, and text carets before taking full-page PNG screenshots. When `base` and `head` have different dimensions, `ui-review-kit` pads both images onto a shared canvas. It then runs `pixelmatch` (`threshold: 0.1`, `includeAA: false`, `diffMask: true`) to build a transparent magenta diff mask.

`report.json` stores `diffPixels`, `diffRatio`, `overlapDiffPixels`, `overlapDiffRatio`, and `paddingDiffPixels`. A check counts as a visual change when `diffRatio` exceeds `0.001`.

### Layout regressions

The collector checks two deterministic DOM conditions on each page.

- Horizontal overflow triggers when `document.documentElement.scrollWidth > window.innerWidth`. The collector records up to 10 offending element selectors.
- Broken images trigger when `img.complete && img.naturalWidth === 0`.

New `head` layout issues stay separate from pre-existing `base` issues.

### Console and hydration

The collector records `console.error`, `console.warn`, and uncaught `pageerror` events. Messages that match hydration error patterns get tagged as `hydration`. To reduce noise, `ui-review-kit` strips origins, query strings, and `:line:col` suffixes before comparing fingerprints between `base` and `head`.

Only new `head` errors, `pageerror` events, and `hydration` warnings fail the run. Pre-existing `base` errors stay listed separately.

### Network diff

The collector inspects `fetch` and `xhr` responses grouped by `(method, pathname)`. It reports added and removed endpoints, HTTP status changes, and added or removed top-level keys on JSON object responses. A status drop from `< 400` to `>= 400` counts as a network regression.

### Single-file HTML report

The CLI bundles the React viewer and escapes `<`, `>`, `&`, `U+2028`, and `U+2029` when injecting report data into `report.html`.

The viewer has a sidebar filter (`All` and `Failed`) and five detail tabs: `Visual`, `Issues`, `Layout`, `Console`, and `Network`.

- The `Visual` tab has a sticky before/after slider (`0%`, `50%`, `100%` presets and arrow keys), a side-by-side mode with an optional diff mask toggle, and pixel diff overlays (`On Head`, `On Base`, `Mask only`) with adjustable opacity. It also has 1:1 lightbox zoom, viewport overflow guides for both preset and custom widths, and a dimension change summary bar.
- The `Issues` tab puts new layout, console, and network regressions on one screen and lists non-regression network changes below.

## CLI flags

| Flag                     | Default                             | Description                                                                            |
| ------------------------ | ----------------------------------- | -------------------------------------------------------------------------------------- |
| `--base <url>`           | Required unless config/`--base-ref` | Base environment URL (`http:` or `https:` only).                                       |
| `--head <url>`           | Required unless config/`--base-ref` | Head environment URL (`http:` or `https:` only).                                       |
| `--base-ref <ref>`       | None                                | Base git ref to compare against the working tree using a temporary `git worktree`.     |
| `--serve-cmd <cmd>`      | Required with `--base-ref`          | Shell command to start base and head servers (supports `PORT` and `{port}`).           |
| `--base-setup-cmd <cmd>` | None                                | Optional setup command run inside the temporary base worktree before serving.          |
| `--ready-path <path>`    | `/`                                 | HTTP path polled until local servers return status 200 to 499.                         |
| `--ready-timeout <ms>`   | `30000`                             | Local server startup timeout in milliseconds.                                          |
| `--url <url>`            | Positional arg for `inspect`        | Target URL for the `inspect` subcommand.                                               |
| `--routes <list>`        | `/`                                 | Comma-separated routes to check (for example `/,/pricing`).                            |
| `--crawl` / `--no-crawl` | `false`                             | Automatically discover same-origin links starting from `--routes`.                     |
| `--max-routes <n>`       | `10`                                | Maximum routes to collect when `--crawl` is enabled.                                   |
| `--viewports <list>`     | `desktop,mobile`                    | Comma-separated viewports (`desktop`, `mobile`, `WxH`, or `name:WxH`).                 |
| `--mask <selectors>`     | None                                | Comma-separated CSS selectors to mask during screenshot capture.                       |
| `--storage-state <path>` | None                                | Path to a Playwright `storageState` JSON file for authenticated pages.                 |
| `--header <Name:Value>`  | None                                | Extra HTTP header sent on every request (repeatable, excluded from outputs).           |
| `--concurrency <n>`      | `2`                                 | Maximum concurrent route/viewport checks.                                              |
| `--out <dir>`            | `.ui-review-kit`                    | Output directory for `report.json`, `report.html`, and `images/`.                      |
| `--markdown-out <path>`  | None                                | Write a Markdown summary file for pull request comments.                               |
| `--fail-on <mode>`       | `regressions`                       | Failure policy: `none`, `regressions`, or `visual` (`inspect`: `none`, `regressions`). |
| `--open` / `--no-open`   | `true` in local TTY, `false` in CI  | Open `report.html` in the default browser after completion.                            |
| `--timeout <ms>`         | `15000`                             | Navigation timeout per route in milliseconds.                                          |
| `--config`, `-c <path>`  | `./ui-review-kit.config.json`       | Path to JSON config file (auto-loaded when present).                                   |
| `--no-config`            | `false`                             | Ignore `ui-review-kit.config.json` in the current directory.                           |
| `--json`                 | `false`                             | Print a base64-free JSON summary (or structured exit code 2 error) to stdout.          |
| `--help`, `-h`           | `false`                             | Print usage help and exit `0`.                                                         |
| `--version`, `-v`        | `false`                             | Print CLI version and schema version (`0.1`) and exit `0`.                             |

## Exit codes

| Exit code | Meaning                                                                                                                                         |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`       | Review completed without breaching `--fail-on`.                                                                                                 |
| `1`       | Review breached `--fail-on` (`regressions`: `summary.status === 'fail'`; `visual`: `summary.status === 'fail'` or `summary.visualChanges > 0`). |
| `2`       | Invalid CLI arguments, invalid config file, unsupported URL protocol, missing browser binary, server startup failure, or runtime failure.       |

## Scope and limits in v0.3.0

`ui-review-kit` keeps its runtime scope small in `v0.3.0`.

- Playwright Chromium is not installed automatically during package install. Install it once with `npx playwright install chromium` or `pnpm dlx playwright install chromium`.
- When `--base-setup-cmd` is omitted during `--base-ref` runs, `ui-review-kit` symlinks `node_modules` from the current repository into the temporary worktree. If dependencies changed between the base ref and your working tree, pass `--base-setup-cmd`.
- `--crawl` follows rendered same-origin `<a href>` links only. Routes that require button clicks or form submissions must be listed in `--routes`.
- Page stabilization waits up to 3 seconds for `networkidle` and up to 1.5 seconds for pending images. Slow third-party widgets or long-polling requests can still settle after the capture window.
- JSON response diffing compares top-level object keys only. Nested object fields and top-level JSON arrays are skipped.
- `ui-review-kit mcp` uses stdio transport only. HTTP and SSE transports are not included.

## Workspace packages

This monorepo has four pnpm packages.

- `packages/core` (`@ui-review-kit/core`): Playwright collector, route crawler, `pngjs` and `pixelmatch` visual diff engine, layout/console/network diffing, and summary scoring.
- `packages/viewer` (`@ui-review-kit/viewer`): React and Vite report UI compiled into one HTML file via `vite-plugin-singlefile`. It reads `ReviewReport` data only.
- `packages/cli` (`ui-review-kit`): argument parser, config loader, git worktree runner, stdio MCP server, Markdown and JSON summary writers, inline-script HTML serializer, and exit code handling.
- `examples/demo-app` (`@ui-review-kit/demo-app`): Vite fixture app with `base` and `head` variants plus a `/api/plans` endpoint for local demos and end-to-end tests.

## Development

Use `pnpm` with Node 22 (pinned in `.nvmrc`):

```bash
pnpm install
pnpm peers check
pnpm run check
pnpm run build
pnpm run test:e2e
```

## License

MIT

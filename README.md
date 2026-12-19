# ui-review-kit

[![npm version](https://img.shields.io/npm/v/ui-review-kit)](https://www.npmjs.com/package/ui-review-kit)

`ui-review-kit` compares a `base` URL against a `head` URL in Playwright and writes `report.html`, `report.json`, and PNG diffs under `<out>/images/`. It checks visual diffs, layout regressions, console errors, hydration warnings, and API changes across desktop (`1440x900`) and mobile (`375x812`).

One command produces a single-file HTML report you can open offline or attach to a pull request.

![Visual before and after comparison slider in ui-review-kit report](docs/assets/report-visual-slider.png)

![Layout, console, and network regression view in ui-review-kit report](docs/assets/report-regressions.png)

## Quick start

You need Node 20+ and Playwright Chromium. Start your `base` and `head` servers first, then run the CLI against both URLs:

```bash
npx ui-review-kit \
  --base http://127.0.0.1:4173 \
  --head http://127.0.0.1:4174 \
  --routes /,/pricing
```

With `pnpm`:

```bash
pnpm dlx ui-review-kit \
  --base http://127.0.0.1:4173 \
  --head http://127.0.0.1:4174 \
  --routes /,/pricing
```

The short alias `urk` runs the same command.

If Playwright Chromium is missing on your machine, install it once:

```bash
npx playwright install chromium
# or with pnpm:
pnpm dlx playwright install chromium
```

To run the fixture app in this repository:

```bash
pnpm install
pnpm run build
pnpm run test:e2e
```

## Configuration file

`ui-review-kit` loads `./ui-review-kit.config.json` automatically when the file exists.

```json
{
  "$schema": "https://raw.githubusercontent.com/ChaeHo95/ui-review-kit/main/packages/cli/ui-review-kit.schema.json",
  "base": "http://127.0.0.1:4173",
  "head": "http://127.0.0.1:4174",
  "routes": ["/", "/pricing"],
  "viewports": ["desktop", "mobile"],
  "out": ".ui-review-kit",
  "markdownOut": ".ui-review-kit/summary.md",
  "failOn": "regressions",
  "timeout": 15000,
  "open": false
}
```

Precedence follows `CLI flags > config file > built-in defaults`. With a config file in place, you can run `npx ui-review-kit` with no flags or override a single option such as `npx ui-review-kit --routes /pricing`.

Relative `out` and `markdownOut` paths in a config file resolve from the config file directory. Pass `--config <path>` (`-c <path>`) to load a custom file, or `--no-config` to ignore `./ui-review-kit.config.json`. Unknown keys, wrong types, or invalid JSON exit with code `2`.

## GitHub Actions

Use `ChaeHo95/ui-review-kit@v0.2` in pull request workflows to run the comparison, append a Markdown summary to the job summary, upload `report.html`, `report.json`, `summary.md`, and `images/` as an artifact, and post or update a sticky pull request comment:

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
      - uses: ChaeHo95/ui-review-kit@v0.2
        with:
          base-url: http://127.0.0.1:4173
          head-url: http://127.0.0.1:4174
          routes: /,/pricing
          fail-on: regressions
```

You can also generate the same Markdown summary locally with `--markdown-out <path>`. If a fork pull request lacks comment permissions (HTTP 403), the action logs a warning and preserves the original CLI exit code.

## AI coding agent workflow

Coding agents can run `ui-review-kit` in non-interactive JSON mode after UI edits:

```bash
npx ui-review-kit --routes /pricing --no-open --json
```

Stdout contains one JSON object with no base64 image strings.

- On exit code `0` or `1`, `ok`, `exitCode`, and `checks` report per-route `layout` (`horizontalOverflow` and `brokenImages`), `console` errors, `network` regressions and JSON key diffs, and `visual` metrics.
- Each check points `visual.images` to the saved PNG files (`base`, `head`, `diff`) under `<out>/images/` so multimodal agents can inspect changed routes directly.
- On exit code `2`, stdout returns `{ "ok": false, "exitCode": 2, "error": { "code", "message", "hint" } }` with recovery hints for `BROWSER_MISSING`, `NAVIGATION_FAILED`, `CONFIG_ERROR`, `INVALID_ARGS`, and `RUNTIME_ERROR`.

See `SKILL.md` at the repository root for the full agent verification loop.

## What ui-review-kit checks

Each route and viewport pair opens `base` first and `head` second in headless Chromium.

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

- The `Visual` tab has a sticky before/after slider (`0%`, `50%`, `100%` presets and arrow keys), a side-by-side mode with an optional diff mask toggle, and pixel diff overlays (`On Head`, `On Base`, `Mask only`) with adjustable opacity. It also has 1:1 lightbox zoom, viewport overflow guides, and a dimension change summary bar.
- The `Issues` tab puts new layout, console, and network regressions on one screen and lists non-regression network changes below.

## CLI flags

| Flag                    | Default                            | Description                                                                   |
| ----------------------- | ---------------------------------- | ----------------------------------------------------------------------------- |
| `--base <url>`          | Required unless set in config      | Base environment URL (`http:` or `https:` only).                              |
| `--head <url>`          | Required unless set in config      | Head environment URL (`http:` or `https:` only).                              |
| `--routes <list>`       | `/`                                | Comma-separated routes to check (for example `/,/pricing`).                   |
| `--viewports <list>`    | `desktop,mobile`                   | Comma-separated viewport presets (`desktop`, `mobile`).                       |
| `--out <dir>`           | `.ui-review-kit`                   | Output directory for `report.json`, `report.html`, and `images/`.             |
| `--markdown-out <path>` | None                               | Write a Markdown summary file for pull request comments.                      |
| `--fail-on <mode>`      | `regressions`                      | Failure policy: `none`, `regressions`, or `visual`.                           |
| `--open` / `--no-open`  | `true` in local TTY, `false` in CI | Open `report.html` in the default browser after completion.                   |
| `--timeout <ms>`        | `15000`                            | Navigation timeout per route in milliseconds.                                 |
| `--config`, `-c <path>` | `./ui-review-kit.config.json`      | Path to JSON config file (auto-loaded when present).                          |
| `--no-config`           | `false`                            | Ignore `ui-review-kit.config.json` in the current directory.                  |
| `--json`                | `false`                            | Print a base64-free JSON summary (or structured exit code 2 error) to stdout. |
| `--help`, `-h`          | `false`                            | Print usage help and exit `0`.                                                |
| `--version`, `-v`       | `false`                            | Print CLI version and schema version (`0.1`) and exit `0`.                    |

## Exit codes

| Exit code | Meaning                                                                                                                                         |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`       | Review completed without breaching `--fail-on`.                                                                                                 |
| `1`       | Review breached `--fail-on` (`regressions`: `summary.status === 'fail'`; `visual`: `summary.status === 'fail'` or `summary.visualChanges > 0`). |
| `2`       | Invalid CLI arguments, invalid config file, unsupported URL protocol, missing browser binary, or runtime failure.                               |

## Scope and limits in v0.2.0

`ui-review-kit` is intentionally narrow in `v0.2.0`.

- Playwright Chromium is not installed automatically during package install. Install it once with `npx playwright install chromium` or `pnpm dlx playwright install chromium`.
- The CLI does not start or stop application servers. Both `base` and `head` must already respond over `http:` or `https:`.
- Checks run sequentially in one headless Chromium instance. Large route lists take linear time.
- Only `desktop` (`1440x900`) and `mobile` (`375x812`) presets are built in. Custom viewport widths are not exposed as CLI flags.
- Page stabilization waits up to 3 seconds for `networkidle` and up to 1.5 seconds for pending images. Slow third-party widgets or long-polling requests can still settle after the capture window.
- JSON response diffing compares top-level object keys only. Nested object fields and top-level JSON arrays are skipped.

## Workspace packages

This monorepo has four pnpm packages.

- `packages/core` (`@ui-review-kit/core`): Playwright collector, `pngjs` and `pixelmatch` visual diff engine, layout/console/network diffing, and summary scoring.
- `packages/viewer` (`@ui-review-kit/viewer`): React and Vite report UI compiled into one HTML file via `vite-plugin-singlefile`. It reads `ReviewReport` data only.
- `packages/cli` (`ui-review-kit`): argument parser, config loader, Markdown and JSON summary writers, inline-script HTML serializer, and exit code handling.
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

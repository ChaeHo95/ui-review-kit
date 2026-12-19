# ui-review-kit

`ui-review-kit` is a runtime frontend reviewer for local development and pull requests.
It opens a `base` URL and a `head` URL in Playwright across desktop (`1440x900`) and mobile (`375x812`) viewports, compares visual, layout, console, hydration, and network behavior, and writes a standalone HTML report (`report.html`) alongside structured JSON (`report.json`).

![Visual before and after comparison slider in ui-review-kit report](docs/assets/report-visual-slider.png)

![Layout, console, and network regression view in ui-review-kit report](docs/assets/report-regressions.png)

## Quick start

Install Node 20+ and Chromium for Playwright, then compare two running `http://` or `https://` URLs:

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

You can also invoke the short alias `urk`. If Playwright Chromium is not installed yet, run:

```bash
npx playwright install chromium
# or with pnpm:
pnpm dlx playwright install chromium
```

To try the built-in fixture app from this repository:

```bash
pnpm install
pnpm run build
pnpm run test:e2e
```

## What it checks

- Visual diff: captures full-page PNG screenshots with CSS animations and transitions disabled, pads mismatched dimensions onto a shared canvas, and computes `diffPixels` and `diffRatio` with `pixelmatch`.
- Layout regressions: checks horizontal overflow (`document.documentElement.scrollWidth > window.innerWidth` with up to 10 offending element selectors) and broken images (`img.complete && img.naturalWidth === 0`). New head issues stay separate from pre-existing base issues.
- Console and hydration regressions: records `console.error`, `console.warn`, uncaught `pageerror`, and hydration warnings, strips origins, query strings, and `:line:col` suffixes for fingerprinting, and separates new regressions from base noise.
- Network regressions: tracks XHR and fetch requests by `(method, pathname)`, reports added and removed endpoints, marks status changes from `< 400` to `>= 400` as regressions, and diffs top-level JSON object response keys.
- Single-file HTML report: bundles a React viewer into `report.html` with an interactive before/after slider, side-by-side view, pixel diff view, route filter, and tabs for visual, layout, console, and network diffs.

## CLI flags

| Flag                   | Default                            | Description                                                         |
| ---------------------- | ---------------------------------- | ------------------------------------------------------------------- |
| `--base <url>`         | Required                           | Base environment URL (`http:` or `https:` only).                    |
| `--head <url>`         | Required                           | Head environment URL (`http:` or `https:` only).                    |
| `--routes <list>`      | `/`                                | Comma-separated routes to check (for example `/,/pricing`).         |
| `--viewports <list>`   | `desktop,mobile`                   | Comma-separated viewport presets (`desktop`, `mobile`).             |
| `--out <dir>`          | `.ui-review-kit`                   | Output directory for `report.json` and `report.html`.               |
| `--fail-on <mode>`     | `regressions`                      | Failure policy: `none`, `regressions`, or `visual`.                 |
| `--open` / `--no-open` | `true` in local TTY, `false` in CI | Open `report.html` in the default browser after completion.         |
| `--timeout <ms>`       | `15000`                            | Navigation timeout per route in milliseconds.                       |
| `--json`               | `false`                            | Print a compact JSON summary to stdout instead of the text summary. |
| `--help`, `-h`         | `false`                            | Print usage help and exit `0`.                                      |
| `--version`, `-v`      | `false`                            | Print CLI version and schema version and exit `0`.                  |

## Exit codes

| Exit code | Meaning                                                                                                                                         |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`       | Review completed without breaching `--fail-on`.                                                                                                 |
| `1`       | Review breached `--fail-on` (`regressions`: `summary.status === 'fail'`; `visual`: `summary.status === 'fail'` or `summary.visualChanges > 0`). |
| `2`       | Invalid CLI arguments, unsupported URL protocol, missing browser binary, or runtime failure.                                                    |

## Comparison

| Check                                          | Screenshot-only diff tools | Manual browser review | `ui-review-kit`                         |
| ---------------------------------------------- | -------------------------- | --------------------- | --------------------------------------- |
| Full-page pixel diff and slider                | Yes                        | No                    | Yes                                     |
| Horizontal overflow and broken image detection | No                         | Manual                | Deterministic per route and viewport    |
| New vs pre-existing console and hydration diff | No                         | Manual                | Fingerprinted base vs head diff         |
| XHR/fetch status and JSON key diff             | No                         | Manual                | Automatic per `(method, pathname)`      |
| Portable single-file HTML report               | Rarely                     | No                    | Single `report.html` plus `report.json` |

## Architecture

The workspace uses `pnpm` with four packages and strict package boundaries:

- `packages/core` (`@ui-review-kit/core`): pure TypeScript Playwright collector, visual diff engine (`pngjs` and `pixelmatch`), layout/console/network diffing, and summary scoring.
- `packages/viewer` (`@ui-review-kit/viewer`): React and Vite report UI compiled into a single HTML file with `vite-plugin-singlefile`. Reads `ReviewReport` data only.
- `packages/cli` (`ui-review-kit`): CLI parser, report runner, safe inline-script HTML serializer, terminal and JSON summaries, and exit code handling.
- `examples/demo-app` (`@ui-review-kit/demo-app`): Vite fixture app with `base` and `head` variants and `/api/plans` middleware for local demos and end-to-end tests.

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

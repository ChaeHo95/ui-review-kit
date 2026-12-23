# CLI and configuration

Use the [page review guide](audit.md) for accessibility checks and design observations.

## Compare your working tree with Git

Run this command in a Vite project whose `dev` script accepts `--host` and `--port`. Git must be able to resolve `main` locally.

```bash
pnpm dlx ui-review-kit@0.7.19 \
  --base-ref main \
  --serve-cmd "pnpm dev --host 127.0.0.1 --port {port} --strictPort" \
  --routes /pricing --no-open --json
```

The CLI checks out the reference commit in a temporary worktree. It runs the same command there and in your current directory, so the head server sees uncommitted changes. Each server gets its own `PORT` and `{port}` value. The CLI stops the servers and removes the worktree after comparison.

By default the base worktree links to existing `node_modules` directories at the repository root and in the current package. If the dependency versions differ, pass `--base-setup-cmd "pnpm install --frozen-lockfile"`. This runs in the base package before either server starts. Only run setup and server commands you trust.

The readiness check accepts HTTP 200 through 499. A 404 can therefore count as ready. Set `--ready-path /health` to choose another path. The default `--ready-timeout` is 30000 ms. Setup has a separate limit of four times that timeout or 120 seconds, whichever is longer.

## Configure repeat runs

Save this example as `ui-review-kit.config.json` in your working directory. Run `pnpm dlx ui-review-kit@0.7.19` to use it, or add `--routes /pricing --no-crawl` to check one route.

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

## CLI reference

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
| `--color-scheme`                        | Ask each page for its `light` or `dark` theme. The default is `light`.                                                                               |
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

[Back to the guides](../README.md#guides)

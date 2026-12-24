# CLI and configuration

Use the [page review guide](audit.md) for accessibility checks and design observations.

## Set up a project

After you install the package, run these commands at the root of your app.

```bash
pnpm exec urk init
pnpm exec urk doctor
```

`init` creates `ui-review-kit.config.json`, copies the [agent guide](agents.md#install-the-agent-guide) to `.agents/skills/ui-review-kit/` and prints a server entry for an MCP client. Replace the two URLs in the config with your own. Pass `--config`, `--skill` or `--mcp` to run single steps. An existing file with other content stays as it is, and the output marks it as `skipped`. Add `--force` to replace it. `init` never replaces a symbolic link. It prints the MCP entry and does not edit the configuration of any client.

`doctor` checks the Node.js version, starts Chromium once, validates the config file and compares the version of the installed guide with the CLI.

| Exit code | `doctor`                                                                         | `init`                                              |
| --------- | -------------------------------------------------------------------------------- | --------------------------------------------------- |
| `0`       | Everything is ready.                                                             | Finished. A skipped file does not change the code.  |
| `1`       | A warning: the agent guide is missing or is for another version.                 | Not used.                                           |
| `2`       | An error: old Node.js, no working Chromium, an invalid config or a wrong option. | A wrong option or a file that could not be written. |

A project without a config file passes, because the file is optional. If your agent uses the MCP tools alone, you can ignore the warning about the guide. Both commands accept `--json`. In `doctor`, read `checks[].status`, `message` and `fix`.

## Compare your working tree with Git

Run this command in a Vite project whose `dev` script accepts `--host` and `--port`. Git must be able to resolve `main` locally.

```bash
pnpm dlx ui-review-kit@0.11.0 \
  --base-ref main \
  --serve-cmd "pnpm dev --host 127.0.0.1 --port {port} --strictPort" \
  --routes /pricing --no-open --json
```

The CLI checks out the reference commit in a temporary worktree. It runs the same command there and in your current directory, so the head server sees uncommitted changes. Each server gets its own `PORT` and `{port}` value. The CLI stops the servers and removes the worktree after comparison.

By default the base worktree uses the packages that are installed in your project. It gets `node_modules` folders of its own with a link to each package, so the base server keeps its cache to itself and your project does not change. A package of your workspace leads to its version at the base ref. If Next.js is installed, the worktree gets a copy, because Turbopack does not follow links out of the checkout. The copy takes a few seconds. On Windows it is not made, so pass `--base-setup-cmd` for Next.js there.

Pass `--base-setup-cmd "pnpm install --frozen-lockfile"` when the base ref needs other dependency versions. If packages of your workspace need a build, add it to the command, for example `&& pnpm --filter @acme/ui build`. Otherwise base uses the current build and the other files that Git ignores in these packages, and every check lists a warning when such a package changed. The package in which you run the comparison always makes its own build, for example with `--serve-cmd "pnpm build && pnpm preview --port {port}"`. The setup command runs in the base package before either server starts. Only run setup and server commands you trust.

Stop a development server that already runs in the project. Next.js 16 and Vite 8.4 refuse to start a second one there. With Vite you can add `--bypass-lock` to the server command instead.

The readiness check accepts HTTP 200 through 499. A 404 can therefore count as ready. Set `--ready-path /health` to choose another path. The default `--ready-timeout` is 30000 ms. Setup has a separate limit of four times that timeout or 120 seconds, whichever is longer.

## Use a URL with a path

Without `--routes`, a command checks the page that the URL names. `inspect http://127.0.0.1:3000/pricing` checks `/pricing`, and so does a comparison when both URLs name that page. The `routes` of a config file are then not checked, and a note on stderr says so.

With `--routes`, the path of the URL comes before each route. This command compares `/pr-1/pricing` with `/pr-2/pricing` on one host:

```bash
pnpm dlx ui-review-kit@0.11.0 \
  --base https://preview.example.com/pr-1/ \
  --head https://preview.example.com/pr-2/ \
  --routes /,/pricing --no-open
```

Two different paths are the folders of two previews, so the `routes` of a config file are opened below them as well. A URL can also name the file of a start page: the routes of `/pr-1/index.html` are in `/pr-1/`.

A route that already starts with the path is opened as it is. If your routes start at the root of the host, leave the path out of the URL.

## Configure repeat runs

Save this example as `ui-review-kit.config.json` in your working directory. Run `pnpm dlx ui-review-kit@0.11.0` to use it, or add `--routes /pricing --no-crawl` to check one route.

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

Set `visualMinRegionPixels` in the file to change the size at which one dense changed region or one repeated [faint color change](checks.md#faint-color-changes) counts as a visual change. The default is 100. Use 0 to count visual changes by `diffRatio` alone. The `--visual-min-region-pixels` flag and the MCP comparison tools take the same value. Set `scrollPage` to `true` to scroll each page before the capture; `--scroll-page` and the MCP check tools take the same option.

Use `baseRef` and `serveCmd` in place of `base` and `head` for a Git comparison. Combining the two modes in one file gives exit code 2. Inspect still requires a target URL.

## CLI reference

| Option                                  | Behavior                                                                                                                                                    |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inspect`, `--url`                      | Pass one target after `inspect` or supply it with `--url`.                                                                                                  |
| `--base`, `--head`                      | Compare two HTTP or HTTPS servers.                                                                                                                          |
| `--base-ref`, `--serve-cmd`             | Compare a branch, tag or commit with the working tree.                                                                                                      |
| `--base-setup-cmd`                      | Prepare the temporary checkout before startup.                                                                                                              |
| `--ready-path`, `--ready-timeout`       | Poll `/` for up to 30000 ms by default.                                                                                                                     |
| `--routes`                              | Comma-separated paths below the [path of the URL](#use-a-url-with-a-path). The default is the page that the URL names.                                      |
| `--crawl`, `--no-crawl`, `--max-routes` | Discover links from the target or head page. The default is off. The default cap is 10 routes.                                                              |
| `--scroll-page`, `--no-scroll-page`     | Scroll each page to the bottom before the capture so content that loads on scroll is included. The default is off.                                          |
| `--color-scheme`                        | Ask each page for its `light` or `dark` theme. The default is `light`. The `audit` and `scenario` commands accept it too.                                   |
| `--viewports`                           | Use `desktop` (1440x900), `mobile` (375x812), a size such as `1280x800` or a named size such as `tablet:768x1024`. Both presets run by default.             |
| `--mask`                                | Cover comma-separated CSS selectors in screenshots. Layout checks still see those elements.                                                                 |
| `--storage-state`                       | Load a Playwright storage state file for a signed-in session.                                                                                               |
| `--header`                              | Send an extra header on each request. Repeat for more headers, for example `--header "X-Preview:staging"`. The `audit` command accepts it too.              |
| `--concurrency`                         | Run up to two route and viewport checks at once by default. A comparison loads base and head together. Use 1 to load one page at a time.                    |
| `--visual-min-region-pixels`            | Set the size at which one dense changed region or one faint color change counts. The default is 100. Use 0 to count by `diffRatio` alone. Comparisons only. |
| `--timeout`                             | Allow 15000 ms per navigation and per screenshot by default.                                                                                                |
| `--out`, `--markdown-out`               | Set the output directory and optional Markdown file. The default directory is `.ui-review-kit`.                                                             |
| `--fail-on`                             | Choose `regressions`, `none` or, for comparisons, `visual`.                                                                                                 |
| `--open`, `--no-open`                   | Control whether the browser opens the comparison. The default is on in a local interactive terminal and off in CI.                                          |
| `--config`, `-c`, `--no-config`         | Select a JSON file or skip automatic config discovery.                                                                                                      |
| `--json`                                | Print a compact summary or error on stdout.                                                                                                                 |
| `--help`, `-h`, `--version`, `-v`       | Show usage or the CLI and schema versions.                                                                                                                  |

Keep credentials out of URLs. Store authentication files outside version control and use a test account. Screenshots can include whatever that account sees.

[Back to the guides](../README.md#guides)

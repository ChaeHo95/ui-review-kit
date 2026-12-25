[ui-review-kit](../README.md) / [Guides](README.md) / Reference

# Commands and options

`urk` is the short name of `ui-review-kit`. Put `pnpm exec` or `npx` in front of each command, or see [the other ways to start it](getting-started.md#install).

| Command                                | Use                                                    | Guide                                              |
| -------------------------------------- | ------------------------------------------------------ | -------------------------------------------------- |
| `urk --base-ref REF --serve-cmd CMD`   | Compare your working tree with a branch, tag or commit | [Compare two versions](compare.md)                 |
| `urk --base URL --head URL`            | Compare two running servers                            | [Compare two versions](compare.md)                 |
| `urk inspect URL`                      | Check one running app                                  | [Get started](getting-started.md)                  |
| `urk audit URL`                        | Review the accessibility and design of one page        | [Review accessibility and design](audit.md)        |
| `urk scenario PLAN.json --out DIR`     | Compare what each role sees after clicks and input     | [Compare screens by role](scenarios.md)            |
| `urk history OLD.json NEW.json`        | Count what changed between saved reports               | [Read a report](reports.md#compare-report-history) |
| `urk init` and `urk doctor`            | Set up a project and check the setup                   | [Set up a project](#set-up-a-project)              |
| `urk mcp`                              | Start the MCP server for an AI agent                   | [MCP server](mcp.md)                               |
| `urk mcp-http REPORT.json --port PORT` | Let an MCP client read one saved report                | [Share a report](mcp.md#share-a-read-only-report)  |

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

## Exit codes

| Command                 | `0`                                    | `1`                                                        | `2`                                                           |
| ----------------------- | -------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------- |
| A comparison, `inspect` | The run met the policy of `--fail-on`. | The run found something that the policy forbids.           | The run did not finish.                                       |
| `audit`                 | The audit finished.                    | It found a violation and `--fail-on accessibility` is set. | The audit did not finish.                                     |
| `scenario`              | Every role passed.                     | A role has a change, a new issue or another HTTP status.   | At least one role was not verified, or the plan is not valid. |
| `history`               | The reports were compared.             | Not used.                                                  | A report is missing or not valid.                             |

[Set up a project](#set-up-a-project) has the codes of `init` and `doctor`. A run that you stop with Ctrl+C ends with 130.

## Options of a check

These options belong to `inspect` and to both kinds of comparison. A [config file](configuration.md) can set most of them.

### What to open

| Option                                  | Default                                       | What it does                                                                                                  |
| --------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `--base`, `--head`                      | None                                          | The URLs of two servers to compare                                                                            |
| `--base-ref`, `--serve-cmd`             | None                                          | A branch, tag or commit to compare with the working tree, and the command that starts each version            |
| `--base-setup-cmd`                      | None                                          | A command that prepares the temporary checkout before its server starts                                       |
| `--ready-path`, `--ready-timeout`       | `/`, 30000 ms                                 | The path that must answer before the check starts, and how long to wait for it                                |
| `--url`                                 | None                                          | The page for `inspect`, if you do not write it after the command                                              |
| `--routes`                              | The page of the URL, or `/` with `--base-ref` | Comma-separated paths below the [path of the URL](compare.md#use-a-url-with-a-path)                           |
| `--crawl`, `--no-crawl`, `--max-routes` | Off, 10 pages                                 | Follow links on the same site from the target or head page                                                    |
| `--viewports`                           | `desktop,mobile`                              | `desktop` (1440x900), `mobile` (375x812), a size such as `1280x800` or a named size such as `tablet:768x1024` |
| `--storage-state`                       | Signed out                                    | A Playwright storage state file with a [saved sign-in](auth.md)                                               |
| `--header`                              | None                                          | An extra header for each request, such as `--header "X-Preview:staging"`. Repeat it for more headers          |

### How to capture

| Option                              | Default  | What it does                                                                                                       |
| ----------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------ |
| `--color-scheme`                    | `light`  | Ask each page for its `light` or `dark` theme                                                                      |
| `--scroll-page`, `--no-scroll-page` | Off      | Scroll each page to the bottom before the capture, so content that loads on scroll is included                     |
| `--mask`                            | None     | Cover comma-separated CSS selectors in screenshots. Layout checks still see those elements                         |
| `--timeout`                         | 15000 ms | The limit for each navigation and each screenshot                                                                  |
| `--concurrency`                     | 2        | The number of checks at the same time. A comparison loads base and head together. Use 1 to load one page at a time |

### What to do with the result

| Option                          | Default                           | What it does                                                                                                                 |
| ------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `--fail-on`                     | `regressions`                     | `regressions`, `none` or, for comparisons, `visual`. See [Choose what fails a run](compare.md#choose-what-fails-a-run)       |
| `--visual-min-region-pixels`    | 100                               | The size at which one dense changed region or one faint color change counts. 0 counts by `diffRatio` alone. Comparisons only |
| `--out`                         | `.ui-review-kit`                  | The folder for the reports and images                                                                                        |
| `--markdown-out`                | None                              | A Markdown summary for a pull request. Comparisons only                                                                      |
| `--open`, `--no-open`           | On in a local terminal, off in CI | Open the report in the browser. Comparisons only                                                                             |
| `--json`                        | Off                               | Print one JSON object with the result or the error                                                                           |
| `--config`, `-c`, `--no-config` | `ui-review-kit.config.json`       | Use another config file or none                                                                                              |

`--help` or `-h` shows the usage, and `--version` or `-v` shows the versions of the CLI and the report schema.

## Options of the other commands

| Command    | Options                                                                                                                                                        |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audit`    | `--out`, `--viewports`, `--storage-state`, `--header`, `--color-scheme` and `--json` as above, and `--fail-on none` (the default) or `--fail-on accessibility` |
| `scenario` | `--out`, which is required, and `--color-scheme`. It always prints JSON                                                                                        |
| `history`  | None. It takes two or more `report.json` files and always prints JSON                                                                                          |
| `mcp-http` | `--port`, which is required. The token comes from the variable `UI_REVIEW_KIT_MCP_TOKEN`                                                                       |
| `mcp`      | None. The variable `UI_REVIEW_KIT_MCP_MAX_IMAGE_FRAME_BYTES` sets the [limit for one image](mcp.md#handle-large-screenshots)                                   |
| `init`     | `--config`, `--skill` and `--mcp` select single steps. `--force` replaces existing files, and `--json` prints JSON                                             |
| `doctor`   | `--json`                                                                                                                                                       |

Relative paths start at the working directory. A path inside a config file or a scenario plan starts at the folder of that file.

[Previous: Check design tokens and components](design-evidence.md) | [All guides](README.md) | [Next: Config file](configuration.md)

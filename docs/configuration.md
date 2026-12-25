[ui-review-kit](../README.md) / [Guides](README.md) / Reference

# Config file

Put the options that you repeat into `ui-review-kit.config.json` at the root of the project. `pnpm exec urk` without arguments then runs that comparison, and the [GitHub action](ci.md) can read the same file.

## Compare your working tree with a branch

```json
{
  "$schema": "https://raw.githubusercontent.com/chaeho95/ui-review-kit/main/packages/cli/ui-review-kit.schema.json",
  "baseRef": "origin/main",
  "serveCmd": "pnpm dev --host 127.0.0.1 --port {port} --strictPort",
  "routes": ["/", "/pricing"],
  "viewports": ["desktop", "mobile", "tablet:768x1024"],
  "mask": [".timestamp"]
}
```

`origin/main` works on your computer and in a workflow, where the checkout has no local `main`. With the `$schema` line, editors such as VS Code complete and check the keys.

## Compare two servers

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

A file has either `baseRef` with `serveCmd`, or `base` with `head`. Both in one file end the run with exit code 2.

## How the values combine

1. A flag on the command line overrides the key in the file, and a key overrides the default. `--no-crawl`, `--no-scroll-page` and `--no-open` turn off what the file turns on.
2. Headers add up. The browser sends those of the file and those of the command line, and the command line wins for a name that both have.
3. When both URLs on the command line name one page, or the URL of `inspect` names one, only that page is checked. The `routes` of the file are left out, and a note on stderr says so. Add `--routes` to choose others.

The paths in `out`, `markdownOut` and `storageState` start at the folder of the config file. The CLI reads the file in the working directory. Use `--config FILE` for another one and `--no-config` for none.

`inspect` reads the same file and still needs a URL. `audit` and `scenario` read only `colorScheme`. The MCP tools do not read the file, so an agent passes each option itself. An unknown key, a wrong type or invalid JSON ends the run with exit code 2 and a message that names the place.

## Keys

| Key                     | Flag                         | Default                     | Value                                                                                                                               |
| ----------------------- | ---------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `$schema`               | None                         | None                        | The address of the JSON Schema, for editors                                                                                         |
| `base`                  | `--base`                     | None                        | The URL of the old version                                                                                                          |
| `head`                  | `--head`                     | None                        | The URL of the new version                                                                                                          |
| `baseRef`               | `--base-ref`                 | None                        | The branch, tag or commit to compare with the working tree                                                                          |
| `serveCmd`              | `--serve-cmd`                | None                        | The command that starts each version, with `{port}` or the `PORT` variable                                                          |
| `baseSetupCmd`          | `--base-setup-cmd`           | None                        | A command that runs in the temporary checkout before its server starts                                                              |
| `readyPath`             | `--ready-path`               | `"/"`                       | The path that must answer before the check starts                                                                                   |
| `readyTimeout`          | `--ready-timeout`            | `30000`                     | How long to wait for the servers, in milliseconds                                                                                   |
| `routes`                | `--routes`                   | The page of the URL, or `/` | A list of paths, such as `["/", "/pricing"]`                                                                                        |
| `crawl`                 | `--crawl`                    | `false`                     | `true` follows links on the same site                                                                                               |
| `maxRoutes`             | `--max-routes`               | `10`                        | The highest number of pages with `crawl`                                                                                            |
| `viewports`             | `--viewports`                | `["desktop", "mobile"]`     | A list of `desktop`, `mobile`, sizes such as `1280x800` and named sizes such as `tablet:768x1024`                                   |
| `colorScheme`           | `--color-scheme`             | `"light"`                   | `"light"` or `"dark"`                                                                                                               |
| `scrollPage`            | `--scroll-page`              | `false`                     | `true` scrolls each page before the capture                                                                                         |
| `mask`                  | `--mask`                     | None                        | A list of CSS selectors to cover in the screenshots                                                                                 |
| `storageState`          | `--storage-state`            | None                        | The path of a saved [sign-in state](auth.md)                                                                                        |
| `headers`               | `--header`                   | None                        | An object with header names and values. Keep secrets out of a file that you commit                                                  |
| `timeout`               | `--timeout`                  | `15000`                     | The limit for each navigation and each screenshot, in milliseconds                                                                  |
| `concurrency`           | `--concurrency`              | `2`                         | The number of checks at the same time                                                                                               |
| `failOn`                | `--fail-on`                  | `"regressions"`             | `"regressions"`, `"visual"` or `"none"`. For `inspect`, `"visual"` counts as `"regressions"`                                        |
| `visualMinRegionPixels` | `--visual-min-region-pixels` | `100`                       | The size at which a changed region or a [faint color change](checks.md#faint-color-changes) counts. `0` counts by `diffRatio` alone |
| `out`                   | `--out`                      | `".ui-review-kit"`          | The folder for the reports and images                                                                                               |
| `markdownOut`           | `--markdown-out`             | None                        | The path of a Markdown summary                                                                                                      |
| `open`                  | `--open`                     | On in a local terminal      | `true` or `false` for opening the report in the browser                                                                             |

[Previous: Commands and options](cli.md) | [All guides](README.md) | [Next: What the checks measure](checks.md)

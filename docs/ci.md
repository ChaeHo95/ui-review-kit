[ui-review-kit](../README.md) / [Guides](README.md) / Automate

# GitHub Actions and CI

## Compare a pull request with its base branch

Describe the comparison in `ui-review-kit.config.json` at the root of the project. The action and your own machine then use the same settings:

```json
{
  "baseRef": "origin/main",
  "serveCmd": "pnpm dev --host 127.0.0.1 --port {port} --strictPort",
  "baseSetupCmd": "pnpm install --frozen-lockfile",
  "routes": ["/", "/pricing"]
}
```

Save this workflow as `.github/workflows/ui-review.yml`:

```yaml
name: UI review
on: pull_request

permissions:
  contents: read
  pull-requests: write

jobs:
  ui-review:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: pnpm/action-setup@v6
      - uses: actions/setup-node@v7
        with:
          node-version: 22
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - uses: chaeho95/ui-review-kit@v0.12
        with:
          config: ui-review-kit.config.json
```

`fetch-depth: 0` downloads the whole history, because the comparison checks out the commit of `origin/main` next to the pull request. `pnpm/action-setup` reads the pnpm version from the `packageManager` field of `package.json`. `baseSetupCmd` installs the packages of the base commit, so a pull request that updates a dependency is compared with the old version. You can leave it out if the packages rarely change. The [Git comparison](compare.md#compare-your-working-tree-with-git) then uses the packages of the pull request on both sides.

The action writes a job summary, uploads the report and keeps one comment on the pull request up to date. A later step can read `status`, `exit-code`, `report-html`, `report-json` and `summary-markdown` from its outputs.

## Compare two running servers

Add this step to a job after both servers respond on the runner. Two deployed previews work the same way and need no checkout. The example leaves the comment on the pull request out.

```yaml
- uses: chaeho95/ui-review-kit@v0.12
  with:
    base-url: http://127.0.0.1:4173
    head-url: http://127.0.0.1:4174
    routes: /,/pricing
    fail-on: regressions
    comment: 'false'
```

## Set the inputs of the action

An input that you set wins over a [config file](configuration.md). Without `fail-on`, the `failOn` of that file applies, or `regressions` if there is none. The action installs the Chromium build that its CLI version needs, even if your project uses another version of Playwright. If the CLI cannot be installed or started, `status` is `error` and `exit-code` is `2`.

Set `color-scheme: dark` to capture the dark theme of pages that follow `prefers-color-scheme`. Leave the input empty for the light default. Any other value stops the run with exit code 2.

The artifact has the reports, the Markdown summary and the PNG files. Set `upload-artifact: 'false'` to skip the upload and `comment: 'false'` to leave the comment out. The comment needs the permission `pull-requests: write`. A pull request from a fork may have a read-only token. The action then prints a warning and keeps the exit code of the CLI.

The [action definition](https://github.com/chaeho95/ui-review-kit/blob/main/action.yml) lists all inputs and outputs on `main`. The action revision and the CLI package version are separate. Set `version` to choose a published CLI or `cli-path` to test a local build.

## Decide what fails CI

| Exit code | Meaning                                 | Next step                                                                                            |
| --------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `0`       | The run met the selected policy.        | Check visual changes if the task affects appearance.                                                 |
| `1`       | The run completed and broke the policy. | Read the results, fix the affected route and repeat the check.                                       |
| `2`       | The CLI could not complete the run.     | Read `error.code`, `error.message` and `error.hint` in JSON mode. Discard results from earlier runs. |

The default policy, `--fail-on regressions`, fails on new layout issues, counted console errors or network regressions. Inspect evaluates the current page on its own. Compare also accepts `--fail-on visual`, which adds pixel changes to those failure conditions. With `--fail-on none`, a completed run exits 0 even when the report shows failures. Execution errors still exit 2.

The report badge describes the checks. The Failed filter follows the policy for that run. For example, a visual change alone produces WARN. With `--fail-on visual`, that check appears under Failed and the CLI exits 1. The Issues tab counts all listed changes, even warnings that pass the policy.

The other options of a comparison, such as the [screen sizes and the theme](compare.md#choose-the-screen-sizes-and-the-theme), work the same way through the config file.

[Previous: Compare screens by role](scenarios.md) | [All guides](README.md) | [Next: Review with an AI agent](agents.md)

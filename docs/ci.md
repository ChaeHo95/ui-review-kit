# GitHub Actions and CI

## Decide what fails CI

| Exit code | Meaning                                 | Next step                                                                                            |
| --------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `0`       | The run met the selected policy.        | Check visual changes if the task affects appearance.                                                 |
| `1`       | The run completed and broke the policy. | Read the results, fix the affected route and repeat the check.                                       |
| `2`       | The CLI could not complete the run.     | Read `error.code`, `error.message` and `error.hint` in JSON mode. Discard results from earlier runs. |

The default policy, `--fail-on regressions`, fails on new layout issues, counted console errors or network regressions. Inspect evaluates the current page on its own. Compare also accepts `--fail-on visual`, which adds pixel changes to those failure conditions. With `--fail-on none`, a completed run exits 0 even when the report shows failures. Execution errors still exit 2.

The report badge describes the checks. The Failed filter follows the policy for that run. For example, a visual change alone produces WARN. With `--fail-on visual`, that check appears under Failed and the CLI exits 1. The Issues tab counts all listed changes, even warnings that pass the policy.

Give each viewport size a unique name. If two sizes share a name, the first size wins and the CLI writes a warning to stderr.

## Add a GitHub Actions step

Add this step to a job after both servers respond on the runner. The example uses the `v0.11` action and leaves PR comments off.

```yaml
- uses: chaeho95/ui-review-kit@v0.11
  with:
    base-url: http://127.0.0.1:4173
    head-url: http://127.0.0.1:4174
    routes: /,/pricing
    fail-on: regressions
    comment: 'false'
```

From the `v0.9` action, set `color-scheme: dark` to capture the dark theme of pages that follow `prefers-color-scheme`. Leave the input empty for the light default. Any other value stops the run with exit code 2.

An input that you set wins over a [config file](cli.md#configure-repeat-runs). Without `fail-on`, the `failOn` of that file applies, or `regressions` if there is none. The action installs the Chromium build that its CLI version needs, even if your project uses another version of Playwright. If the CLI cannot be installed or started, `status` is `error` and `exit-code` is `2`.

The action appends a job summary and uploads the reports, Markdown and PNGs by default. Set `upload-artifact: 'false'` to skip the upload. For a sticky PR comment, set `comment: 'true'` and grant the job `pull-requests: write`. A fork may have a read-only token. A 403 on the comment produces a warning and preserves the CLI exit code.

The [action definition](https://github.com/chaeho95/ui-review-kit/blob/main/action.yml) lists all inputs and outputs on `main`. The action revision and the CLI package version are separate. Set `version` to choose a published CLI or `cli-path` to test a local build.

[Back to the guides](../README.md#guides)

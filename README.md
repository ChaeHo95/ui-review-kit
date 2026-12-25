# ui-review-kit

[![npm version](https://img.shields.io/npm/v/ui-review-kit)](https://www.npmjs.com/package/ui-review-kit)
[![Node.js version](https://img.shields.io/node/v/ui-review-kit)](https://www.npmjs.com/package/ui-review-kit)
[![CI status](https://github.com/chaeho95/ui-review-kit/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/chaeho95/ui-review-kit/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](https://github.com/chaeho95/ui-review-kit/blob/main/LICENSE)

`ui-review-kit` compares two versions of your web app in Chromium, such as your working tree and a Git branch. One offline HTML report shows the changed pixels, content wider than the screen, new console errors and failed API calls. It needs no account and no stored baseline screenshots.

[Open a live report](https://chaeho95.github.io/ui-review-kit/) | [Get started](https://github.com/chaeho95/ui-review-kit/blob/main/docs/getting-started.md) | [All guides](https://github.com/chaeho95/ui-review-kit/blob/main/docs/README.md) | [Upgrade notes](https://github.com/chaeho95/ui-review-kit/blob/main/docs/upgrading.md)

![The report tints the changed parts of the demo home page pink, draws a box around the changed area and lists the colors that became another color.](docs/assets/report-visual-overlay.png)

This report compares two builds of the demo app in this repository. Pink marks the changed pixels, and the sentence above the screenshot says what changed.

## Quick start

You need Node.js 20 or later. Install the tool and its browser in your project:

```bash
pnpm add -D ui-review-kit@0.12.3
pnpm dlx playwright@1.66.1 install chromium
```

Start your app and check one page. This prints layout issues, console errors and failed requests at desktop and mobile size:

```bash
pnpm exec urk inspect http://127.0.0.1:3000/pricing
```

To compare your changes with `main`, stop the app and let the tool start both versions:

```bash
pnpm exec urk --base-ref main \
  --serve-cmd "pnpm dev --host 127.0.0.1 --port {port} --strictPort" \
  --routes /,/pricing
```

These flags fit Vite. For Next.js, the command is `pnpm dev --hostname 127.0.0.1 --port {port}`. The report opens in your browser when the comparison is done, and the exit code tells a script how it ended:

| Exit code | Meaning                                                                     |
| --------- | --------------------------------------------------------------------------- |
| `0`       | Nothing new is broken. The report can still show visual changes to look at. |
| `1`       | Your version has a new layout issue, console error or failed request.       |
| `2`       | The run did not finish. The error says why.                                 |

With npm, use `npm install -D`, `npx playwright@1.66.1 install chromium` and `npx urk`. [Get started](https://github.com/chaeho95/ui-review-kit/blob/main/docs/getting-started.md) explains each step.

## What it checks

| Area           | What the result lists                                                                             | Fails a run by default                       |
| -------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Screenshots    | Changed pixels and areas, recolored parts, content that moved, a page that grew or shrank         | No, add `--fail-on visual`                   |
| Layout         | Content that runs past the edge of the screen, also inside a dialog, and images that did not load | Yes                                          |
| Console        | Errors, uncaught exceptions and hydration warnings                                                | Yes                                          |
| Network        | `fetch` and XHR calls that answer with HTTP 400 or higher                                         | Yes                                          |
| JSON responses | Top-level keys that an API added or removed                                                       | No                                           |
| Accessibility  | Violations of the axe-core rules, and rules that a person has to check                            | No, add `--fail-on accessibility` to `audit` |
| Design         | Headings no larger than the text, tight line spacing, uneven lists                                | Never, only `audit` lists it                 |

A comparison counts only what is new. An error that the old version logs as well stays visible in the report and does not fail the run.

## What you can do

Put `pnpm exec` or `npx` in front of each command.

| Task                                              | Command                              | Guide                                                                                                       |
| ------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Check one running app                             | `urk inspect URL`                    | [Get started](https://github.com/chaeho95/ui-review-kit/blob/main/docs/getting-started.md)                  |
| Compare your changes with a branch, tag or commit | `urk --base-ref REF --serve-cmd CMD` | [Compare two versions](https://github.com/chaeho95/ui-review-kit/blob/main/docs/compare.md)                 |
| Compare two servers or deployed previews          | `urk --base URL --head URL`          | [Compare two versions](https://github.com/chaeho95/ui-review-kit/blob/main/docs/compare.md)                 |
| Review the accessibility and design of a page     | `urk audit URL`                      | [Review accessibility and design](https://github.com/chaeho95/ui-review-kit/blob/main/docs/audit.md)        |
| Compare what each role sees after clicks          | `urk scenario PLAN.json --out DIR`   | [Compare screens by role](https://github.com/chaeho95/ui-review-kit/blob/main/docs/scenarios.md)            |
| Count what changed between saved reports          | `urk history OLD.json NEW.json`      | [Read a report](https://github.com/chaeho95/ui-review-kit/blob/main/docs/reports.md#compare-report-history) |
| Write a config file and check the setup           | `urk init` and `urk doctor`          | [Commands and options](https://github.com/chaeho95/ui-review-kit/blob/main/docs/cli.md#set-up-a-project)    |

## Automate the checks

### GitHub Actions

Add this step after your workflow has installed the packages. The action reads the comparison from the config file, adds a summary to the job and keeps one comment on the pull request up to date.

```yaml
- uses: chaeho95/ui-review-kit@v0.12
  with:
    config: ui-review-kit.config.json
```

The [CI guide](https://github.com/chaeho95/ui-review-kit/blob/main/docs/ci.md) has the whole workflow and an example of the file.

### AI agents

`urk mcp` is a local MCP server with seven tools. This command registers it in Claude Code. For Codex, replace `claude` with `codex`.

```bash
claude mcp add ui-review-kit -- pnpm dlx ui-review-kit@0.12.3 mcp
```

Then ask for the review in your own words:

> Compare my working tree with main on /pricing at mobile size. Show me each changed area and the cause of every new issue. Fix the overflow and run the same check again.

Two of the tools run your shell commands or click in your app. Read [which clients ask before such a call](https://github.com/chaeho95/ui-review-kit/blob/main/docs/mcp.md#approval-prompts) before you register the server.

## Guides

The [list of guides](https://github.com/chaeho95/ui-review-kit/blob/main/docs/README.md) says what is on each page. Links at the end of a page lead to the next one.

| Category          | Guides                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start             | [Get started](https://github.com/chaeho95/ui-review-kit/blob/main/docs/getting-started.md)                                                                                                                                                                                                                                                                                                                                                                                                  |
| Check and compare | [Compare two versions](https://github.com/chaeho95/ui-review-kit/blob/main/docs/compare.md), [Read a report](https://github.com/chaeho95/ui-review-kit/blob/main/docs/reports.md), [Review accessibility and design](https://github.com/chaeho95/ui-review-kit/blob/main/docs/audit.md), [Check pages behind a sign-in](https://github.com/chaeho95/ui-review-kit/blob/main/docs/auth.md), [Compare screens by role](https://github.com/chaeho95/ui-review-kit/blob/main/docs/scenarios.md) |
| Automate          | [GitHub Actions and CI](https://github.com/chaeho95/ui-review-kit/blob/main/docs/ci.md), [Review with an AI agent](https://github.com/chaeho95/ui-review-kit/blob/main/docs/agents.md), [MCP server](https://github.com/chaeho95/ui-review-kit/blob/main/docs/mcp.md), [Check design tokens and components](https://github.com/chaeho95/ui-review-kit/blob/main/docs/design-evidence.md)                                                                                                    |
| Reference         | [Commands and options](https://github.com/chaeho95/ui-review-kit/blob/main/docs/cli.md), [Config file](https://github.com/chaeho95/ui-review-kit/blob/main/docs/configuration.md), [What the checks measure](https://github.com/chaeho95/ui-review-kit/blob/main/docs/checks.md), [Private data](https://github.com/chaeho95/ui-review-kit/blob/main/docs/privacy.md), [Troubleshooting](https://github.com/chaeho95/ui-review-kit/blob/main/docs/troubleshooting.md)                       |
| Project           | [Upgrade notes](https://github.com/chaeho95/ui-review-kit/blob/main/docs/upgrading.md), [Development](https://github.com/chaeho95/ui-review-kit/blob/main/docs/development.md)                                                                                                                                                                                                                                                                                                              |

## Limits

- The checks run in Chromium only. Firefox and Safari can render the same page in another way.
- Both versions have to run during the comparison. The tool keeps no approved screenshots from earlier runs.
- Content that never comes to rest, such as an animated image, can differ in every run. Cover it with `--mask`.

[What the checks measure](https://github.com/chaeho95/ui-review-kit/blob/main/docs/checks.md#limits) lists the other limits and the smallest changes that the default settings find. A report contains your screenshots and console messages, so read [what stays out of it](https://github.com/chaeho95/ui-review-kit/blob/main/docs/privacy.md) before you share one.

## Contribute

To report a wrong result, [open an issue](https://github.com/chaeho95/ui-review-kit/issues/new) with the output of `urk --version`, your operating system and the smallest page that shows it. Leave tokens and private screenshots out. For a security problem, use the [private form](https://github.com/chaeho95/ui-review-kit/security/policy) instead. The [development guide](https://github.com/chaeho95/ui-review-kit/blob/main/docs/development.md) explains how to run the demo and the tests. The code is under the [MIT license](https://github.com/chaeho95/ui-review-kit/blob/main/LICENSE).

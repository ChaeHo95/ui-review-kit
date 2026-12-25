# ui-review-kit

[![npm version](https://img.shields.io/npm/v/ui-review-kit)](https://www.npmjs.com/package/ui-review-kit)
[![Node.js version](https://img.shields.io/node/v/ui-review-kit)](https://www.npmjs.com/package/ui-review-kit)
[![CI status](https://github.com/chaeho95/ui-review-kit/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/chaeho95/ui-review-kit/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](https://github.com/chaeho95/ui-review-kit/blob/main/LICENSE)

`ui-review-kit` compares two versions of your web app in Chromium, such as your working tree and a Git branch. One offline HTML report shows the changed pixels, content wider than the screen, new console errors and failed API calls. It needs no account and no stored baseline screenshots.

Run it before you merge a change to a web interface, on your machine or in GitHub Actions. An AI agent can run the same checks over MCP and read the findings as JSON.

[Open the live demo report](https://chaeho95.github.io/ui-review-kit/) | [Browse the guides](https://github.com/chaeho95/ui-review-kit#guides) | [Read the upgrade notes](https://github.com/chaeho95/ui-review-kit/blob/main/docs/upgrading.md) | [Report an issue](https://github.com/chaeho95/ui-review-kit/issues/new)

![The report tints the changed parts of the demo home page pink, draws a box around the changed area and lists the colors that became another color.](docs/assets/report-visual-overlay.png)

This report compares two builds of the demo app in this repository. Pink marks the changed pixels, and the sentence above the screenshot says what changed.

| Topic        | Sections                                                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| First run    | [What it checks](#what-it-checks), [Install](#install), [Check one page](#check-one-page), [Compare two versions](#compare-two-versions)    |
| Results      | [Read the report](#read-the-report), [Choose what fails a run](#choose-what-fails-a-run)                                                    |
| Setup        | [Commands and options](#commands-and-options), [Save your settings](#save-your-settings)                                                    |
| Automation   | [Run it in GitHub Actions](#run-it-in-github-actions), [Connect an AI agent](#connect-an-ai-agent)                                          |
| Other checks | [Review accessibility and design](#review-accessibility-and-design), [Compare screens by role](#compare-screens-by-role)                    |
| Background   | [Private data](#private-data), [Speed and detection](#speed-and-detection), [Limits](#limits), [Guides](#guides), [Contribute](#contribute) |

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

A comparison counts only what is new. An error that the old version logs as well stays visible in the report and does not fail the run. The guide on [how the checks work](https://github.com/chaeho95/ui-review-kit/blob/main/docs/checks.md) gives the exact limits.

## Install

You need Node.js 20 or later. Run these commands in your project.

```bash
pnpm add -D ui-review-kit@0.12.1
pnpm dlx playwright@1.66.1 install chromium
pnpm exec urk doctor
```

`urk` is the short name of the `ui-review-kit` command. Each release needs the Chromium build of its own Playwright version. If that build is missing, the CLI prints the command that installs it. `urk doctor` checks Node.js and the config file, starts Chromium once and looks for the guide that AI agents read. A new project does not have this guide yet, so `doctor` ends with a warning and exit code 1. You can ignore that if you use no agent.

With npm, use `npm install -D`, `npx playwright@1.66.1 install chromium` and `npx urk`. To try the tool before you add it, replace `pnpm exec urk` with `pnpm dlx ui-review-kit@0.12.1` in any example below.

`pnpm exec urk init` is optional. It writes a [config file](#save-your-settings), copies the guide for agents into the project and prints an entry for an MCP client. Files that you already have stay as they are.

## Check one page

Start your app and name the page.

```bash
pnpm exec urk inspect http://127.0.0.1:3000/pricing
```

`inspect` needs no second version and writes no HTML report. It opens the page at desktop (1440x900) and mobile (375x812) size, prints the number of layout issues, console errors and network errors, and saves both screenshots in `.ui-review-kit/images/`. Add `--json` to get the selectors, messages and request paths behind these numbers.

## Compare two versions

### Your working tree and a branch

One command compares your working tree, uncommitted edits included, with a branch.

```bash
pnpm exec urk --base-ref main \
  --serve-cmd "pnpm dev --host 127.0.0.1 --port {port} --strictPort" \
  --routes /,/pricing
```

The CLI checks out `main` in a temporary Git worktree and runs the command twice, there and in your project. Each server gets a free port through `{port}` and the `PORT` variable. After the comparison, the CLI stops both servers and removes the worktree.

The flags in this example fit Vite, so change them for another dev server. Stop a dev server that already runs in the project, because Next.js 16 and Vite 8.4 refuse to start a second one there. If `main` needs other package versions, add `--base-setup-cmd "pnpm install --frozen-lockfile"`.

### Two running servers

`base` is the old version and `head` is the new one. Both can be local servers or deployed previews.

```bash
pnpm exec urk \
  --base http://127.0.0.1:4173 \
  --head http://127.0.0.1:4174 \
  --routes /,/pricing
```

A check is one page at one screen size. The CLI prints the totals, then the counts of each check and a description of what changed. This excerpt from the demo app in this repository shows the totals and the mobile pricing page.

```text
Checks: 4 | Visual changes: 4 | Console errors: 6 | Layout issues: 3 | Network regressions: 2

  /pricing [mobile] diff=79.57% layout=2 console=3 netReg=1
    2 regions changed. Largest: 201,969 px at x=0, y=244, 375x568. Head is 89px shorter and 157px wider than base. Main color change: #ffffff to #f1f5f9 (128,352 px). 381,395 pixels differ (79.57%).
```

## Read the report

In a local terminal, a comparison opens `.ui-review-kit/report.html` in your browser when it is done. Add `--no-open` to keep it closed. The screenshots are inside the file, so you can attach it to a pull request or read it without a network connection.

![The Issues tab for the mobile pricing page of the demo lists a wide banner, a broken image, three console errors and an API call that changed from HTTP 200 to 500.](docs/assets/report-regressions.png)

Start with the Issues tab of a failed check. In the demo, `div.pricing-wide-banner` ends at 532 pixels on a screen of 375, `/missing-badge.png` does not load, and `GET /api/plans` went from HTTP 200 to 500. The Visual tab then shows the change itself. It opens with the overlay from the first picture, and `Slider`, `Side by side`, `Blink` and `Onion` show both versions in other ways. Press `N` for the next check with an issue and `?` for every shortcut.

The same folder has `report.json` and all screenshots as PNG files. Add `--markdown-out summary.md` for a summary that fits a pull request comment. The [report guide](https://github.com/chaeho95/ui-review-kit/blob/main/docs/reports.md) explains each view and output.

## Choose what fails a run

| Exit code | Meaning                                     | What to do                                                                |
| --------- | ------------------------------------------- | ------------------------------------------------------------------------- |
| `0`       | The run met your policy.                    | Look at the visual changes that the policy allows.                        |
| `1`       | The run found something the policy forbids. | Fix the pages that the output names.                                      |
| `2`       | The run did not finish.                     | Read the error. A report in the output folder can be from an earlier run. |

`--fail-on regressions` is the default and counts new layout issues, console errors and failed requests. Changed pixels alone pass, because only you can tell an intended change from a mistake. Use `--fail-on visual` for a refactoring that must not change the look of a page. With `--fail-on none`, every finished run exits with 0.

## Commands and options

| Command                                | Use                                                    |
| -------------------------------------- | ------------------------------------------------------ |
| `urk --base-ref REF --serve-cmd CMD`   | Compare your working tree with a branch, tag or commit |
| `urk --base URL --head URL`            | Compare two running servers                            |
| `urk inspect URL`                      | Check one running app                                  |
| `urk audit URL`                        | Review the accessibility and design of one page        |
| `urk scenario PLAN.json --out DIR`     | Compare what each role sees after clicks and input     |
| `urk history OLD.json NEW.json`        | Count what changed between saved reports               |
| `urk init` and `urk doctor`            | Set up a project and check the setup                   |
| `urk mcp`                              | Start the MCP server for an AI agent                   |
| `urk mcp-http REPORT.json --port PORT` | Let an MCP client read one saved report                |

These options cover most runs of `inspect` and the two comparisons.

| Option                                          | Effect                                                    | Default             |
| ----------------------------------------------- | --------------------------------------------------------- | ------------------- |
| `--routes /,/pricing`                           | Check these pages                                         | The page of the URL |
| `--crawl`                                       | Follow links on the same site, up to `--max-routes` pages | Off, limit 10       |
| `--viewports mobile,tablet:768x1024`            | Use these screen sizes                                    | `desktop,mobile`    |
| `--mask ".clock,.ad"`                           | Cover content that differs on every load                  | Nothing covered     |
| `--scroll-page`                                 | Load content that appears only after a scroll             | Off                 |
| `--color-scheme dark`                           | Check the dark theme                                      | `light`             |
| `--storage-state FILE`, `--header "Name:Value"` | Open pages behind a sign-in                               | Signed out          |
| `--out DIR`                                     | Save the results here                                     | `.ui-review-kit`    |
| `--json`                                        | Print one JSON object for a script or an agent            | Off                 |

The [CLI reference](https://github.com/chaeho95/ui-review-kit/blob/main/docs/cli.md) lists the rest.

## Save your settings

Put the options that you repeat into `ui-review-kit.config.json` at the root of the project. `pnpm exec urk` without arguments then runs this comparison.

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

A flag on the command line overrides the file. With the `$schema` line, editors such as VS Code complete and check the keys. `origin/main` works on your machine and in a workflow, where the checkout has no local `main`.

## Run it in GitHub Actions

The action reads the same config file. Save this workflow as `.github/workflows/ui-review.yml`:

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
          fetch-depth: 0 # The comparison needs the commits of the base branch.
      - uses: pnpm/action-setup@v6 # Reads the version from "packageManager" in package.json.
      - uses: actions/setup-node@v7
        with:
          node-version: 22
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - uses: chaeho95/ui-review-kit@v0.12
        with:
          config: ui-review-kit.config.json
```

The action installs Chromium, uploads the report as an artifact, adds a summary to the job and keeps one comment on the pull request up to date. Set `comment: 'false'` to leave the comment out. For two deployed previews, pass `base-url` and `head-url` and skip the checkout and install steps. A pull request from a fork has a read-only token. The action then skips the comment with a warning and keeps the result of the check. More inputs are in the [CI guide](https://github.com/chaeho95/ui-review-kit/blob/main/docs/ci.md).

## Connect an AI agent

`urk mcp` is a local MCP server. Most clients read an entry like this one.

```json
{
  "mcpServers": {
    "ui-review-kit": {
      "command": "pnpm",
      "args": ["dlx", "ui-review-kit@0.12.1", "mcp"]
    }
  }
}
```

In Claude Code, run `claude mcp add ui-review-kit -- pnpm dlx ui-review-kit@0.12.1 mcp`. In Codex, replace `claude` with `codex`.

The server has seven tools. `inspect_url`, `compare_urls`, `compare_git_ref`, `audit_url`, `run_scenario` and `compare_history` do the same as the commands above. `get_visual_diff` returns one screenshot, or a crop of one changed area, so that the agent can look at it.

Ask for the review in your own words, for example with this prompt.

> Compare my working tree with main on /pricing at mobile size. Show me each changed area and the cause of every new issue. Fix the overflow and run the same check again.

`compare_git_ref` runs the shell commands that you pass, and `run_scenario` clicks and types in your app. Both declare `destructiveHint: true`, so a client that follows the hint asks you first. In [a test](https://github.com/chaeho95/ui-review-kit/blob/main/docs/agents.md#approval-prompts), Codex, Claude Code, Antigravity and the Claude app in manual mode asked before both. The Claude app in automatic mode and Codex with approvals turned off ran them without asking, so check that setting before you register the server. An agent without MCP can use the CLI with `--json`. `pnpm exec urk init --skill` installs the guide that tells it which field to read first. The page on [agents and MCP](https://github.com/chaeho95/ui-review-kit/blob/main/docs/agents.md) has the setup for desktop clients.

## Review accessibility and design

```bash
pnpm exec urk audit http://127.0.0.1:3000/pricing
```

`audit` runs the default rules of axe-core on one page at both screen sizes and saves `.ui-review-kit/audit.html`.

![The page review of the demo pricing page shows the screenshot next to one color contrast violation on the orange badge.](docs/assets/audit-report.png)

On the demo pricing page it finds white text on an orange badge with too little contrast and names the element, `.eyebrow-badge`. You can [open this review](https://chaeho95.github.io/ui-review-kit/audit/) in your browser. `audit.html` ends with a checklist for the parts that no rule can judge, such as the keyboard focus and the output of a screen reader. Add `--fail-on accessibility` to exit with 1 on a violation. The [page review guide](https://github.com/chaeho95/ui-review-kit/blob/main/docs/audit.md) covers sign-in, the dark theme and the design observations.

## Compare screens by role

A guest, a viewer and an administrator can see three different screens at one address. `scenario` opens the page as each of them, repeats your steps on both versions and compares the result.

```json
{
  "base": "http://127.0.0.1:4173",
  "head": "http://127.0.0.1:4174",
  "route": "/workspace",
  "viewport": "mobile",
  "roles": [
    { "name": "guest", "steps": [{ "action": "visible", "selector": "#sign-in" }] },
    {
      "name": "viewer",
      "storageState": "viewer.json",
      "expectedStatus": 403,
      "steps": [{ "action": "visible", "selector": "#access-notice" }]
    },
    {
      "name": "admin",
      "storageState": "admin.json",
      "steps": [
        { "action": "click", "selector": "#open-settings" },
        { "action": "visible", "selector": "#admin-settings[open]" }
      ]
    }
  ]
}
```

```bash
pnpm exec urk scenario roles.json --out .ui-review-kit/roles
```

A role signs in with a saved Playwright [storage state](https://playwright.dev/docs/auth) or with a header from an environment variable. Each role that finishes has its own report, and `index.html` in the output folder links them. A visual change always fails a scenario.

The demo app has such a page, and the [results of this plan](https://chaeho95.github.io/ui-review-kit/roles/) are online. The guest passes. The viewer fails although both screens look the same, because the new version answers with 200 where `expectedStatus` asks for 403. The admin fails because the settings dialog became wider than the phone.

The [sign-in guide](https://github.com/chaeho95/ui-review-kit/blob/main/docs/auth.md) lists the steps `click`, `hover`, `fill`, `press`, `visible` and `hidden` with examples.

## Private data

The CLI needs no account and sends no usage data. It opens the addresses that you name and writes the results to the output folder. The GitHub action also uploads them as an artifact of your workflow, unless you set `upload-artifact: 'false'`.

Header values, the contents of a storage state and a user name and password in front of the host of a URL stay out of reports, terminal output and error texts. The content of your pages is saved as it is, which includes screenshots, console messages and the query strings of your routes. Use a test account, and look through a report before you share it.

## Speed and detection

Comparing two pages of the [demo app](https://github.com/chaeho95/ui-review-kit/blob/main/docs/development.md) at two screen sizes takes 2.8 seconds on an Apple M3 Pro (median of six runs on 2026-12-25). Version 0.11.0 needed 4.4 seconds for the same pages. The HTML report of this run is 1,350 KiB.

The default limits counted 8 of 13 small edits to one test page. A page background that went from `#ffffff` to `#fafafa` counts, and so does a button that moved by one pixel. A removed icon of 24 pixels, one changed letter and a corner radius that went from 8 to 4 pixels do not. The guide lists [all thirteen edits](https://github.com/chaeho95/ui-review-kit/blob/main/docs/checks.md#tested-edits) with their pixel counts. A lower `--visual-min-region-pixels` catches smaller ones.

## Limits

- The checks run in Chromium only. Firefox and Safari can render the same page in another way.
- Both versions have to run during the comparison. The tool keeps no approved screenshots from earlier runs.
- Content that never comes to rest, such as an animated image or a canvas, can differ in every run. Cover it with `--mask`.
- JSON responses are compared by their top-level keys. Changes in nested fields are not reported.
- A saved storage state has cookies and `localStorage`, but no `sessionStorage`. Use a header for an app that keeps its token there.
- The tests of this repository run in full on Ubuntu and only in part on Windows. A comparison of a Next.js project with a branch needs `--base-setup-cmd` there.

## Guides

| I want to                                                        | Read                                                                                                     |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Understand a change or compare the history of my reports         | [Reports and examples](https://github.com/chaeho95/ui-review-kit/blob/main/docs/reports.md)              |
| Look up an option, set routes or save a configuration            | [CLI reference](https://github.com/chaeho95/ui-review-kit/blob/main/docs/cli.md)                         |
| Look up the limits for pixels, layout and network results        | [How checks work](https://github.com/chaeho95/ui-review-kit/blob/main/docs/checks.md)                    |
| Review accessibility and visual hierarchy                        | [Page review](https://github.com/chaeho95/ui-review-kit/blob/main/docs/audit.md)                         |
| Compare what each role sees after clicks and input               | [Sign-in states and roles](https://github.com/chaeho95/ui-review-kit/blob/main/docs/auth.md)             |
| Set a failure policy or post a pull request summary              | [GitHub Actions and CI](https://github.com/chaeho95/ui-review-kit/blob/main/docs/ci.md)                  |
| Connect an agent, check design tokens or share a report over MCP | [Agents and MCP](https://github.com/chaeho95/ui-review-kit/blob/main/docs/agents.md)                     |
| Update an existing installation                                  | [Upgrade guide](https://github.com/chaeho95/ui-review-kit/blob/main/docs/upgrading.md)                   |
| Run the demo, test a change or submit a fix                      | [Development and contributions](https://github.com/chaeho95/ui-review-kit/blob/main/docs/development.md) |

## Contribute

To report a wrong result, [open an issue](https://github.com/chaeho95/ui-review-kit/issues/new) with the output of `urk --version`, your operating system and the smallest page that shows it. Leave tokens and private screenshots out. The [development guide](https://github.com/chaeho95/ui-review-kit/blob/main/docs/development.md) explains how to run the demo and the tests. The code is under the [MIT license](https://github.com/chaeho95/ui-review-kit/blob/main/LICENSE).

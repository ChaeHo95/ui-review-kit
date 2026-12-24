# ui-review-kit

[![npm version](https://img.shields.io/npm/v/ui-review-kit)](https://www.npmjs.com/package/ui-review-kit)
[![CI status](https://github.com/chaeho95/ui-review-kit/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/chaeho95/ui-review-kit/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](https://github.com/chaeho95/ui-review-kit/blob/main/LICENSE)

Check a web page for layout problems, console errors, and failed requests in Chromium. Compare two builds to see which pixels changed on desktop and mobile, then open the results in an offline HTML report.

[**Open the live demo report**](https://chaeho95.github.io/ui-review-kit/) | [**Run the demo**](https://github.com/chaeho95/ui-review-kit/blob/main/docs/development.md) | [**Browse the guides**](https://github.com/chaeho95/ui-review-kit#guides) | [**Report an issue**](https://github.com/chaeho95/ui-review-kit/issues/new)

## Check a running app

Use Node.js 20 or later and pnpm. In your project, install the CLI and Chromium. Replace the URL with your app's address.

```bash
pnpm add -D ui-review-kit@0.11.0
pnpm exec urk --version
pnpm dlx playwright@1.66.1 install chromium
pnpm exec urk inspect http://127.0.0.1:3000 --routes /
```

Run `pnpm exec urk doctor` to check Node.js, Chromium, the config file and the agent guide. Run `pnpm exec urk init` to create a [config file](https://github.com/chaeho95/ui-review-kit/blob/main/docs/cli.md#set-up-a-project), install the agent guide and print an MCP client entry.

If you see `BROWSER_MISSING`, use the Playwright version in the error hint. Run the install command under the same account as the CLI.

> **Results**
> Read the findings in your terminal and open `.ui-review-kit/images/` to check the desktop and mobile screenshots. `urk` is short for `ui-review-kit`.

For an [accessibility and design review](https://github.com/chaeho95/ui-review-kit/blob/main/docs/audit.md), run `pnpm exec urk audit http://127.0.0.1:3000`. Open `.ui-review-kit/audit.html` offline to inspect screenshots, expand axe findings and follow the manual checklist. Add `--fail-on accessibility` to return exit code 1 for violations.

## Compare two builds

Start the original build on port 4173 and the changed build on port 4174, or substitute your own URLs.

```bash
pnpm exec urk \
  --base http://127.0.0.1:4173 \
  --head http://127.0.0.1:4174 \
  --routes /,/pricing --no-open
```

Open `.ui-review-kit/report.html` and select a route and viewport. The overlay highlights changed pixels in pink. Use the Issues tab to investigate layout, console, and network findings.

![The demo report highlights changes to the home page and outlines each affected region.](docs/assets/report-visual-overlay.png)

### Read the exit code

| Code | Result        | Next step                                          |
| ---- | ------------- | -------------------------------------------------- |
| `0`  | Passed        | Review any visual changes that your policy allows. |
| `1`  | Policy failed | Check the affected routes and viewports.           |
| `2`  | Run failed    | Read the error and fix the command or environment. |

## Guides

| I want to                                                       | Read                                                                                                     |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Check accessibility and visual hierarchy                        | [Page review](https://github.com/chaeho95/ui-review-kit/blob/main/docs/audit.md)                         |
| Understand a change or compare report history                   | [Reports and examples](https://github.com/chaeho95/ui-review-kit/blob/main/docs/reports.md)              |
| Compare a Git branch, set routes, or reuse a configuration      | [CLI reference](https://github.com/chaeho95/ui-review-kit/blob/main/docs/cli.md)                         |
| Compare guest and member screens after clicks                   | [Sign-in states and roles](https://github.com/chaeho95/ui-review-kit/blob/main/docs/auth.md)             |
| Understand pixel thresholds, layout checks, and network results | [How checks work](https://github.com/chaeho95/ui-review-kit/blob/main/docs/checks.md)                    |
| Connect AI agents, check design policies, or share MCP reports  | [Agents and MCP](https://github.com/chaeho95/ui-review-kit/blob/main/docs/agents.md)                     |
| Set a failure policy or post a pull request summary             | [GitHub Actions and CI](https://github.com/chaeho95/ui-review-kit/blob/main/docs/ci.md)                  |
| Update an existing installation                                 | [Upgrade guide](https://github.com/chaeho95/ui-review-kit/blob/main/docs/upgrading.md)                   |
| Run the demo, test a change, or submit a fix                    | [Development and contributions](https://github.com/chaeho95/ui-review-kit/blob/main/docs/development.md) |

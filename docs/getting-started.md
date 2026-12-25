[ui-review-kit](../README.md) / [Guides](README.md) / Start

# Get started

This page takes you from the installation to a comparison of your changes with `main`. You need Node.js 20 or later and a web app that runs on your computer.

## Install

Run these commands in your project.

```bash
pnpm add -D ui-review-kit@0.12.2
pnpm dlx playwright@1.66.1 install chromium
pnpm exec urk doctor
```

`urk` is the short name of the `ui-review-kit` command. Each release needs the Chromium build of its own Playwright version. If that build is missing, the CLI prints the command that installs it.

`urk doctor` checks Node.js and the config file, starts Chromium once and looks for the guide that AI agents read. A new project does not have this guide yet, so the command ends with a warning and exit code 1:

```text
OK      node: Node.js 22.23.4
OK      chromium: Chromium starts.
OK      config: No ui-review-kit.config.json. It is optional.
WARNING skill: Missing in .agents/skills/ui-review-kit: SKILL.md, scripts/design-evidence.mjs.
        Run "ui-review-kit init --skill". Skip this if your agent uses the MCP tools alone.
```

You can ignore this warning if you use no agent.

The guides use pnpm. With npm, replace the start of each command:

| pnpm                                          | npm                                      |
| --------------------------------------------- | ---------------------------------------- |
| `pnpm add -D ui-review-kit@0.12.2`            | `npm install -D ui-review-kit@0.12.2`    |
| `pnpm dlx playwright@1.66.1 install chromium` | `npx playwright@1.66.1 install chromium` |
| `pnpm exec urk`                               | `npx urk`                                |

To try the tool before you add it to a project, replace `pnpm exec urk` with `pnpm dlx ui-review-kit@0.12.2`.

## Check one page

Start your app and name a page.

```bash
pnpm exec urk inspect http://127.0.0.1:3000/pricing
```

`inspect` needs no second version and writes no HTML report. It opens the page at desktop (1440x900) and mobile (375x812) size, prints what it found and saves both screenshots in `.ui-review-kit/images/`. The pricing page of the [demo app](development.md) has mistakes on purpose and gives this result:

```text
ui-review-kit inspect: FAIL
URL: http://127.0.0.1:4174/pricing
Checks: 2 | Layout issues: 3 | Console errors: 6 | Network errors: 2

Route checks:
  /pricing [desktop] status=fail layout=1 console=3 netErr=1 screenshot=/work/app/.ui-review-kit/images/pricing-desktop-inspect.png
  /pricing [mobile] status=fail layout=2 console=3 netErr=1 screenshot=/work/app/.ui-review-kit/images/pricing-mobile-inspect.png
```

Add `--json` to get the selectors, messages and request paths behind these numbers.

## Compare your changes with main

This command compares your working tree, uncommitted edits included, with the `main` branch.

```bash
pnpm exec urk --base-ref main \
  --serve-cmd "pnpm dev --host 127.0.0.1 --port {port} --strictPort" \
  --routes /,/pricing
```

The CLI checks out `main` in a temporary Git worktree and runs the command twice, there and in your project. Each server gets a free port through `{port}` and the `PORT` variable. After the comparison, the CLI stops both servers and removes the worktree.

`--serve-cmd` has to fit your dev server. These commands ran with Vite 8.4.6 and Next.js 16.5.3 on macOS:

| Dev server | With pnpm                                              | With npm                                                     |
| ---------- | ------------------------------------------------------ | ------------------------------------------------------------ |
| Vite       | `pnpm dev --host 127.0.0.1 --port {port} --strictPort` | `npm run dev -- --host 127.0.0.1 --port {port} --strictPort` |
| Next.js    | `pnpm dev --hostname 127.0.0.1 --port {port}`          | `npm run dev -- --hostname 127.0.0.1 --port {port}`          |

Any other server has to listen on 127.0.0.1 at the port from `{port}` or the `PORT` variable.

Stop a dev server that already runs in the project, because Next.js 16 and Vite 8.4 refuse to start a second one there. If `main` needs other package versions, add `--base-setup-cmd "pnpm install --frozen-lockfile"`. A Next.js project on Windows always needs that option. [Compare two versions](compare.md) explains what the temporary checkout contains and how to compare two servers that already run.

## Read the result

In a local terminal, the comparison opens `.ui-review-kit/report.html` in your browser when it is done. Add `--no-open` to keep it closed.

![The Issues tab for the mobile pricing page of the demo lists a wide banner, a broken image, three console errors and an API call that changed from HTTP 200 to 500.](assets/report-regressions.png)

Start with the Issues tab of a failed check. In the demo, `div.pricing-wide-banner` ends at 532 pixels on a screen of 375, `/missing-badge.png` does not load, and `GET /api/plans` went from HTTP 200 to 500. The Visual tab then shows the change itself. It opens with an overlay that marks the changed pixels, and `Slider`, `Side by side`, `Blink` and `Onion` show both versions in other ways. Press `N` for the next check with an issue and `?` for every shortcut.

The exit code tells a script how the run ended:

| Exit code | Meaning                                     | What to do                                                                |
| --------- | ------------------------------------------- | ------------------------------------------------------------------------- |
| `0`       | The run met your policy.                    | Look at the visual changes that the policy allows.                        |
| `1`       | The run found something the policy forbids. | Fix the pages that the output names.                                      |
| `2`       | The run did not finish.                     | Read the error. A report in the output folder can be from an earlier run. |

Changed pixels alone do not fail a run, because only you can tell an intended change from a mistake. [Choose what fails a run](compare.md#choose-what-fails-a-run) shows how to change that.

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

`pnpm exec urk init` writes a file like this with two URLs for you to replace. It also installs the guide for agents and prints an entry for an MCP client. The [config file](configuration.md) page lists every key.

## Continue

| I want to                                         | Read                                    |
| ------------------------------------------------- | --------------------------------------- |
| Compare two deployed previews                     | [Compare two versions](compare.md)      |
| Check pages that need an account                  | [Check pages behind a sign-in](auth.md) |
| Run the comparison for every pull request         | [GitHub Actions and CI](ci.md)          |
| Let an AI agent run the checks                    | [Review with an AI agent](agents.md)    |
| Find out why a run stopped or a change is missing | [Troubleshooting](troubleshooting.md)   |

[All guides](README.md) | [Next: Compare two versions](compare.md)

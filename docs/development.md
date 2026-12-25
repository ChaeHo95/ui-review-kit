[ui-review-kit](../README.md) / [Guides](README.md) / Project

# Development

This page explains how to build the repository, run its demo and tests, and send a change.

## Run the repository demo

Use Node.js 22 and pnpm 12.11.2 to build the repository. Start in a directory where you keep your projects.

```bash
git clone https://github.com/chaeho95/ui-review-kit.git
cd ui-review-kit
pnpm install --frozen-lockfile
pnpm --filter ui-review-kit exec playwright install chromium
pnpm run build
pnpm run test:e2e
```

`test:e2e` runs the scripts in `scripts/run-e2e.mjs` at the same time, by default as many as half of the CPU cores and at least two. Each script gets its own temporary directory and free ports. The longer scripts also run their parts at the same time, and a failure names the part. The run continues after a failure, prints the log of every failed script at the end and exits with code 1. Set `E2E_CONCURRENCY=1` to run one script at a time, or start one script directly with `node scripts/e2e-smoke.mjs`. Add a new `scripts/e2e-*.mjs` file to the list in `scripts/run-e2e.mjs`. A test fails when one is missing.

The smoke test starts both demo variants and removes its temporary reports on exit. To keep a report, start the two servers in separate POSIX terminals at the repository root.

```bash
VITE_DEMO_VARIANT=base pnpm --filter @ui-review-kit/demo-app dev --host 127.0.0.1 --port 4173 --strictPort --bypass-lock
```

```bash
VITE_DEMO_VARIANT=head pnpm --filter @ui-review-kit/demo-app dev --host 127.0.0.1 --port 4174 --strictPort --bypass-lock
```

Run this command in a third terminal. The demo intentionally fails the comparison on `/pricing`, so expect exit code 1 and four checks. Stop each server with Ctrl+C when you finish.

```bash
node packages/cli/dist/index.js --base http://127.0.0.1:4173 --head http://127.0.0.1:4174 --routes /,/pricing --no-open
```

## Build the live demo pages

GitHub Pages shows what three commands find in the demo app. Build the same pages after `pnpm run build`.

```bash
pnpm run build:demo-report
```

| Page                                                               | Command                                              | File in `.demo-pages/`                          |
| ------------------------------------------------------------------ | ---------------------------------------------------- | ----------------------------------------------- |
| [Comparison](https://chaeho95.github.io/ui-review-kit/)            | The comparison above, on `/` and `/pricing`          | `index.html`                                    |
| [Page review](https://chaeho95.github.io/ui-review-kit/audit/)     | `audit` on `/pricing` of the head build              | `audit/index.html`                              |
| [Results by role](https://chaeho95.github.io/ui-review-kit/roles/) | `scenario` with `examples/demo-app/roles/roles.json` | `roles/index.html` and one report for each role |

The script starts both demo variants and prints the size of each file in bytes. It stops when a page lacks one of the demo findings or contains a path from the build machine. Pass `--out` after the script path to write to another directory. Git ignores `.demo-pages/`.

To run the roles alone, start the two servers from the previous section and pass the plan to the CLI. Expect exit code 1.

```bash
node packages/cli/dist/index.js scenario examples/demo-app/roles/roles.json --out .ui-review-kit/roles
```

The page `/workspace` of the demo app reads the role from a plain cookie, so the two state files next to the plan hold no secret. A real app must take the role from a session that the server checks.

The Pages workflow publishes the pages from `main` when the viewer, the core package, the CLI, the demo app, the script or the workflow changes. It also runs on manual start. It does not run for pull requests or releases: the merge that sets a release version already publishes that commit.

## Keep the supported Node.js versions

The published CLI supports Node.js 20 and later, while this repository uses 22. Both packages install the types of Node.js 20, so `pnpm run check` fails when the code calls an API that only a later version has. The CI job `node-versions` builds with 22 and then runs the end-to-end scripts on 20, 24 and 26. To repeat that on your computer, build first, switch the version and run `node scripts/run-e2e.mjs`.

The CI job `windows-e2e` runs the unit tests and the end-to-end scripts on Windows. It skips the tests that need a Unix shell, signals or file permissions, among them the tests of the action.

## Check rendering changes

After the build, run these checks from the repository root.

```bash
node --test scripts/design-evidence.test.mjs
node scripts/e2e-policy.mjs
node scripts/e2e-audit.mjs
```

Run `node scripts/e2e-mcp-tools.mjs` after the build to call the MCP tools of 0.11.0 and the setup commands. The release check runs the same script on the published package.

The source test traces aliases and cycles. Check the active theme and [CSS fallback rules](https://www.w3.org/TR/css-variables/) in the browser. The policy test waits for a delayed control. The audit test checks a pixel below the viewport and the warning for a missing image.

A quiet network can precede the final render. Follow [Playwright's guidance on readiness](https://playwright.dev/docs/api/class-page#page-wait-for-load-state) and check [image decoding](https://developer.mozilla.org/en-US/docs/Web/API/HTMLImageElement/decode) before capture. For more examples, see the [study of visual test instability](https://www.sciencedirect.com/science/article/abs/pii/S0164121226000609).

## Source evidence helper scope and boundaries

The scope of `scripts/design-evidence.mjs` is frozen. Fix defects inside the [supported scope](design-evidence.md#source-evidence-helper-scope-and-boundaries), and keep the parser list and the syntax it reads as they are. The helper reads CSS custom properties in `.css`, `.scss` and `.less` files, static JSX through TypeScript 5, 6 or 7, relative named re-exports and an `export *` statement with one providing module.

Decline requests for `tsconfig` path aliases, bundler plugins, `export * as` namespaces, Sass or Less evaluation, CSS-in-JS, Vue or Svelte parsing, and specificity or shorthand modeling. Those cases belong to the browser capture, where the CLI and MCP tools record what the page renders. Add a new runtime check in `packages/core` when a review needs more evidence.

## Check large reports

Run `node scripts/e2e-viewer.mjs --large` after the build. The CLI compares 100 local routes at two viewport sizes. The test checks all 200 entries, opens the report offline and exercises keyboard navigation and route selection. It prints the HTML size in bytes and the elapsed time through capture and file reads. Viewer interaction time is separate from this measurement.

Start the CI workflow manually to run this check twice after the standard suite. Each run creates a new report. A failure stops the job. Push and pull request runs keep the 30-route fixture.

## Check the viewer size

Every report embeds the viewer, so `pnpm run build` ends with a size check. `packages/viewer/dist/index.html` must stay at or under 307,200 bytes (300 KiB). The check prints the size, the margin and the gzip size, and it fails when the bundle contains the development sample report. CI runs the same check after the build.

```bash
pnpm run check:viewer-budget
```

Pass another limit in bytes after `node scripts/check-viewer-budget.mjs`, or set `VIEWER_BUDGET_BYTES`, to see the failure message.

## Measure screenshot comparisons

Run `pnpm --filter @ui-review-kit/core test visual-diff` to check decode counts, mask totals and alternate encodings. The [PNG specification](https://www.w3.org/TR/png/) describes the lossless filters that allow different files to represent the same pixels.

Run the benchmark on an idle machine. Use the same Node.js version and hardware for both revisions.

```bash
pnpm --filter @ui-review-kit/core build
node scripts/benchmark-visual.mjs
```

Each JSON line describes one case in a fresh process. The script checks changed pixels, mask totals and overlap ratios on every run. It times only `compareScreenshots` and reports the median of seven runs after one warmup. The white 1440 x 3000 control has 57,600 changed pixels before masks. The masks occupy the top of the page.

The two largest cases use 1440 x 10000 images and 500 masks. The first compares identical files. The second changes 40 rows and expects 51,200 changed pixels outside the masks. Allow at least 2 GiB of free memory. The peak resident memory figure includes fixture setup and the Node.js runtime. It excludes browser capture. Compare several runs before you draw conclusions about memory use.

## Change a guide

The list in `docs/README.md` sets the order of the pages. When you add a guide, add it to that list and to the table in `README.md`, and give it the links at its start and end. Keep details out of `README.md`, because npm shows it as the first page. This test names the page and the link that are wrong:

```bash
node --test scripts/docs.test.mjs
```

A section that moves to another page leaves a link on the old page, since the README and the agent guide of a published version still point there.

## Verify a published version

The Verify published CLI workflow waits up to 15 minutes for the exact version and its tarball on npm. It checks every 30 seconds and retries temporary network failures. It runs installation and browser checks once after both resources are available.

If publication succeeds but verification fails, check the failed step. Rerun only Verify published CLI with the same version after the registry catches up. Investigate installation or browser errors before you retry. Keep the existing tag and published version.

## Contribute

Start with the [development guidelines](https://github.com/chaeho95/ui-review-kit/blob/main/AGENTS.md). Fork the repository, create a branch for one change and add a regression test for a bug fix. Use the [pull request template](https://github.com/chaeho95/ui-review-kit/blob/main/.github/pull_request_template.md) to explain what changed, how you tested it and which cases remain unverified.

Run these checks from the repository root after you install dependencies and Chromium.

```bash
pnpm peers check
pnpm run check
pnpm run build
pnpm run test:e2e
pnpm --filter ui-review-kit pack --dry-run
```

`pnpm install` sets up three Git hooks. The pre-commit hook runs ESLint and Prettier on staged files. The commit-msg hook checks the message format in the guidelines. The pre-push hook runs `pnpm run check`. If a hook does not run, restore the hook path with `node scripts/prepare.mjs`. `pnpm run check` reports a wrong hook path in a local checkout.

To [report a bug](https://github.com/chaeho95/ui-review-kit/issues/new), include the CLI version, operating system, Node.js version, a minimal reproduction and the expected and actual results. Replace private URLs and account data with test values. Keep authentication files, headers and private screenshots out of public issues. Review reports before you attach them.

[Previous: Upgrade notes](upgrading.md) | [All guides](README.md)

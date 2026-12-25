[ui-review-kit](../README.md) / [Guides](README.md) / Reference

# Troubleshooting

Exit code 2 means that a run did not finish, and the error names the cause. Exit code 1 is a result: the run finished and found something that your policy forbids. `pnpm exec urk doctor` checks the setup of a project.

## Error codes

With `--json`, a comparison and `inspect` print an `error` object with a `code`, a `message` and a `hint`. The MCP tools return the same codes.

| Code                  | Cause                                                           | What to do                                                                                                           |
| --------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `BROWSER_MISSING`     | The Chromium build of this version is not installed.            | Run the command in `hint` on the computer that runs the check.                                                       |
| `INVALID_ARGS`        | An option is wrong or missing, or a sign-in state is damaged.   | Compare the option with [the reference](cli.md). Save a damaged [sign-in state](auth.md#save-a-sign-in-state) again. |
| `CONFIG_ERROR`        | The config file has a wrong key, a wrong value or invalid JSON. | Correct the key that the message names, or pass `--no-config`.                                                       |
| `SERVER_START_FAILED` | A server of `--base-ref` did not start.                         | See [A server does not start](#a-server-does-not-start).                                                             |
| `NAVIGATION_FAILED`   | A page did not open in time.                                    | Open the address in a browser. Raise `--timeout` if the page needs more than 15 seconds.                             |
| `RUNTIME_ERROR`       | Something else stopped the run.                                 | Read the message. For `Failed to capture`, see [A page cannot be captured](#a-page-cannot-be-captured).              |

`audit`, `scenario` and `history` print their error as one sentence. For an audit, see [Recover from a failed audit](audit.md#recover-from-a-failed-audit).

## A server does not start

`--base-ref` starts your app twice, once from the temporary checkout and once from your project. The error contains the last output of the server.

| What the output says                                                           | Cause                                                              | Fix                                                                                                            |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `Found another Vite dev process`, `Another next dev server is already running` | Next.js 16 and Vite 8.4 allow one server for each project.         | Stop your dev server. With Vite you can add `--bypass-lock` to the command instead.                            |
| `EADDRINUSE`                                                                   | The command uses a fixed port.                                     | Use `{port}` or the `PORT` variable in `--serve-cmd`.                                                          |
| `Cannot find module` or `command not found`                                    | `main` needs other packages than your branch.                      | Add `--base-setup-cmd "pnpm install --frozen-lockfile"`.                                                       |
| `Timed out after 30000ms`                                                      | The server listens on another address or port, or it needs longer. | Let it listen on 127.0.0.1 at `{port}`. Raise `--ready-timeout`, or set `--ready-path` to a path that answers. |
| `Git ref "main" could not be resolved`                                         | The checkout does not have that branch.                            | Run `git fetch origin main` and use `origin/main`. In a workflow, set `fetch-depth: 0`.                        |

On Windows, a Next.js project always needs `--base-setup-cmd`. [Compare your working tree with Git](compare.md#compare-your-working-tree-with-git) describes the temporary checkout.

## A page cannot be captured

`Failed to capture` means that the page loaded and its screenshot did not finish. A web font request that never completes and a script that never ends both cause this. Open the page in a browser and look for them, or raise `--timeout`.

## A page looks signed out

- The session in the state file has ended. Save it again.
- The state was saved at another address. A cookie of `localhost` does not work at `127.0.0.1`, and a token in `localStorage` works only on its own port. A warning in `captureWarnings` names both cases.
- The app keeps its session in IndexedDB or in `sessionStorage`. [Use the state](auth.md#use-the-state) says what works for each.
- The account has no access to this page. Compare the screenshot with the [expected screen](auth.md#confirm-the-screen).

## Every run shows a difference

Compare one version with itself. If that run shows a difference too, the content changes on every load.

- Cover clocks, advertisements and animated images with [`--mask`](compare.md#cover-content-that-changes-on-every-load).
- Look for the warning `Content changed between two captures`. It gives the position of content that still moves.
- Capture both versions on the same computer. Fonts and text rendering differ between operating systems.
- Raise `--visual-min-region-pixels` if small differences without a pattern remain.

## A change is missing

- The report counts a change from a certain size. A removed icon can be too small for it, and the [tested edits](checks.md#tested-edits) show where the limit is. Lower `--visual-min-region-pixels`.
- The changed pixels are there, but the run exits with 0. That is the default policy. Add `--fail-on visual`.
- The content appears after a scroll, a click or a delay. Use `--scroll-page`, or a [scenario](scenarios.md) with a `visible` step.
- The content scrolls inside a container. The screenshot shows only its visible part, and a warning says so.
- The page was not checked. Name it in `--routes`.

## The report is from an earlier run

A run that ends with exit code 2 leaves the earlier files in place. Check the exit code and the time in the report. Use a separate `--out` directory for each run that you want to keep.

An audit that stops with `Another audit is using this output directory` found the folder `.audit-in-progress`. If no audit is running, a stopped run has left it behind. Files in it whose names start with `old-` are earlier results. Move the ones that you need, then delete the folder.

## Get help

To report a wrong result, [open an issue](https://github.com/chaeho95/ui-review-kit/issues/new) with the output of `urk --version`, your operating system and the smallest page that shows it. Leave tokens and private screenshots out. For a security problem, use the [private form](https://github.com/chaeho95/ui-review-kit/security/policy) instead. The [development guide](development.md) explains how to run the demo and the tests. The code is under the [MIT license](https://github.com/chaeho95/ui-review-kit/blob/main/LICENSE).

[Previous: Private data](privacy.md) | [All guides](README.md) | [Next: Upgrade notes](upgrading.md)

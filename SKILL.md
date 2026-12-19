---
name: ui-review-kit
description: Verify frontend changes in headless Chromium through MCP tools (inspect_url, compare_urls, compare_git_ref, get_visual_diff) or non-interactive JSON CLI commands for visual diffs, layout regressions, console or hydration errors, and network failures.
---

# ui-review-kit

Use `ui-review-kit` after editing frontend code to catch layout overflow, broken images, console or hydration errors, network failures, and visual diffs in headless Chromium.

## Prefer MCP tools when connected

When the `ui-review-kit` MCP server is available, use a two-step loop to keep text responses small.

1. Run a structured check first. Every check returns JSON evidence without embedded base64 images.
   - Use `inspect_url` during active development to check one running dev server without a base build.
   - Use `compare_urls` when both `baseUrl` and `headUrl` are already running.
   - Use `compare_git_ref` when you want `ui-review-kit` to check out a base git ref (default `"main"`) in a temporary worktree, start both servers with `serveCmd`, run the diff, and clean up servers and worktree automatically.
2. Call `get_visual_diff` only for routes and viewports that need visual inspection. Pass `route`, `viewport`, `kind` (`"inspect"`, `"base"`, `"head"`, or `"diff"`), and `out` to receive the saved PNG as an MCP image block.

Keep `routes` scoped to edited pages during fast iterations. Set `crawl: true` (with optional `maxRoutes`) for broader coverage before finishing.

## CLI equivalents

When MCP is not configured, run the CLI in non-interactive JSON mode. Stdout prints one JSON object with no base64 strings on every exit code (`0`, `1`, or `2`).

Quick single-URL check on a running dev server:

```bash
npx ui-review-kit inspect http://127.0.0.1:3000 \
  --routes /pricing \
  --json
```

Automatic comparison against a base git ref without manual server startup:

```bash
npx ui-review-kit \
  --base-ref main \
  --serve-cmd "npm run dev -- --port {port}" \
  --crawl \
  --no-open \
  --json
```

Compare two running URLs (or omit static flags when `ui-review-kit.config.json` exists):

```bash
npx ui-review-kit \
  --base http://127.0.0.1:4173 \
  --head http://127.0.0.1:4174 \
  --routes /pricing \
  --no-open \
  --json
```

## Handle exit codes

- Exit code `0` (`ok: true`): no checks breached `--fail-on`. Check `checks[].visual.changed` when visual polish matters for the task.
- Exit code `1` (`ok: false`): one or more checks breached `--fail-on`. Fix the reported regressions, reload or rebuild the app, and re-run the same scoped check.
- Exit code `2` (`ok: false`): execution stopped before checks finished. Read `error.code`, `error.message`, and `error.hint`, fix the blocker, and retry.

## Fix regressions in order

Inspect `checks` for each `{ route, viewport }` entry and fix functional regressions before reviewing visual diffs.

1. Layout regressions (`checks[].layout`):
   - `horizontalOverflow`: inspect `scrollWidth`, `innerWidth`, and `offendingSelectors` to fix elements wider than the viewport.
   - `brokenImages`: fix every image `src` listed in `brokenImages`.
2. Console and hydration errors (`checks[].console`):
   - Fix new `console` errors, uncaught `pageerror` exceptions, and `hydration` mismatches shown in each `{ source, level, message }` entry.
3. Network issues (`checks[].network`):
   - In `inspect` mode, fix requests listed under `network.failed` (`status >= 400`).
   - In compare mode, fix `network.regressions` (`baseStatus < 400` to `headStatus >= 400`) and verify whether `added`, `removed`, or `responseKeysChanged` entries are intentional.
4. Visual inspection (`checks[].visual`):
   - When `visual.changed` is `true`, inspect the saved PNGs via `get_visual_diff` or by opening `visual.images.head` and `visual.images.diff` (and `visual.images.base` when needed).
   - Check `baseDimensions`, `headDimensions`, `overlapDiffRatio`, and `paddingDiffPixels` to distinguish real paint edits from height or overflow shifts.

## Recover from exit code 2 and MCP errors

On CLI exit code `2` or MCP `isError: true`, parse `{ code, message, hint }` and follow `hint`:

- `BROWSER_MISSING`: run `npx playwright install chromium` (or `pnpm dlx playwright install chromium`).
- `NAVIGATION_FAILED`: confirm target servers are reachable over `http:` or `https:` and respond before `--timeout`.
- `SERVER_START_FAILED`: inspect the stderr tail in `message`. Confirm `--serve-cmd` binds to `127.0.0.1` using `PORT` or `{port}`, verify `--ready-path` and `--ready-timeout`, and pass `--base-setup-cmd` (for example `"pnpm install --prefer-offline"`) if the base worktree needs different dependencies.
- `CONFIG_ERROR`: fix invalid JSON, unknown keys, conflicting `baseRef` and `base`/`head` fields, or wrong types in `ui-review-kit.config.json`, or pass `--no-config`.
- `INVALID_ARGS`: fix the CLI flags or tool arguments and retry.
- `RUNTIME_ERROR`: read `error.message`, resolve the underlying failure, and retry.

## Expand scope before finishing

After the edited route passes, run one final check across the full route set (or with `--crawl`) on both `desktop` and `mobile` viewports to catch cross-route regressions.

---
name: ui-review-kit
description: Run ui-review-kit against a base URL and a head URL to verify frontend changes for visual diffs, layout regressions, console or hydration errors, and network regressions using machine-readable JSON output and PNG diffs.
---

# ui-review-kit

Use `ui-review-kit` after editing frontend code to compare a running `base` build against a running `head` build in headless Chromium.

## Verification loop

Run the CLI in non-interactive JSON mode and limit `--routes` to the routes you edited:

```bash
npx ui-review-kit \
  --base http://127.0.0.1:4173 \
  --head http://127.0.0.1:4174 \
  --routes /pricing \
  --no-open \
  --json
```

If `ui-review-kit.config.json` already exists in the workspace, run without repeating static flags and override only the route under test:

```bash
npx ui-review-kit --routes /pricing --no-open --json
```

Stdout contains a single JSON object without embedded base64 images. Parse stdout directly on every exit code (`0`, `1`, or `2`).

## Handle exit codes

- Exit code `0` (`ok: true`): no checks breached `--fail-on`. Check `checks[].visual.changed` if visual polish matters for the task.
- Exit code `1` (`ok: false`): one or more checks breached `--fail-on`. Fix regressions in `checks`, rebuild or reload `head`, and re-run the same scoped command.
- Exit code `2` (`ok: false`): execution failed before comparison finished. Read `error.code`, `error.message`, and `error.hint` from stdout and recover before retrying.

## Fix regressions in order

Inspect `checks` for each `{ route, viewport }` entry and address hard regressions before visual diffs.

1. Layout regressions (`checks[].layout`):
   - `horizontalOverflow`: check `scrollWidth`, `innerWidth`, and `offendingSelectors` to fix elements wider than the viewport.
   - `brokenImages`: fix every image `src` listed in `brokenImages`.
2. Console and hydration errors (`checks[].console`):
   - Fix new `console` errors, uncaught `pageerror` exceptions, and `hydration` mismatches shown in each `{ source, level, message }` item.
3. Network regressions (`checks[].network`):
   - Check `regressions` (`method`, `pathname`, `baseStatus`, `headStatus`) for status drops from `< 400` to `>= 400`.
   - Review `added`, `removed`, and `responseKeysChanged` (`addedKeys`, `removedKeys`) to confirm API changes are intentional.
4. Visual inspection (`checks[].visual`):
   - When `visual.changed` is `true`, open the PNG files at `visual.images.head` and `visual.images.diff` (and `visual.images.base` when needed) with an image reader to inspect the rendered change.
   - Check `baseDimensions`, `headDimensions`, `overlapDiffRatio`, and `paddingDiffPixels` to tell real visual edits apart from height or overflow shifts.

## Recover from exit code 2

On exit code `2`, stdout has `{ ok: false, exitCode: 2, error: { code, message, hint } }`. Follow `error.hint`:

- `BROWSER_MISSING`: run `npx playwright install chromium` (or `pnpm dlx playwright install chromium`).
- `NAVIGATION_FAILED`: verify both `base` and `head` servers are running and reachable over `http:` or `https:`.
- `CONFIG_ERROR`: fix invalid JSON, unknown keys, or field types in `ui-review-kit.config.json`, or pass `--no-config`.
- `INVALID_ARGS`: fix the CLI flag syntax and re-run.
- `RUNTIME_ERROR`: inspect `error.message` and re-run after fixing the underlying failure.

## Expand scope before finishing

After the edited route passes, run the full configured route set across both `desktop` and `mobile` viewports once to catch cross-route regressions.

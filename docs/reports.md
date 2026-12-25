# Compare two builds

Start the reference build on port 4173 and the changed build on port 4174. The CLI calls them `base` and `head`.

```bash
pnpm dlx ui-review-kit@0.12.2 \
  --base http://127.0.0.1:4173 \
  --head http://127.0.0.1:4174 \
  --routes /,/pricing \
  --markdown-out .ui-review-kit/summary.md \
  --no-open
```

The examples below come from the demo app in this repository, where the changed build restyles the home page and breaks the pricing page. The command prints one line of counts per check and one sentence that says what differs:

```text
ui-review-kit summary: FAIL
Policy: regressions | Exit code: 1
Checks: 4 | Visual changes: 4 | Console errors: 6 | Layout issues: 3 | Network regressions: 2

Route checks:
  / [desktop] diff=45.72% layout=0 console=0 netReg=0
    1 region changed: 592,479 px at x=204, y=20, 1032x645. Main color change: #ffffff to #0f172a (138,751 px). 592,479 pixels differ (45.72%).
  /pricing [mobile] diff=79.57% layout=2 console=3 netReg=1
    2 regions changed. Largest: 201,969 px at x=0, y=244, 375x568. Head is 89px shorter and 157px wider than base. Main color change: #ffffff to #f1f5f9 (128,352 px). 381,395 pixels differ (79.57%).
```

## Read the report

Open `.ui-review-kit/report.html`. The top row counts checks, failures and each kind of issue. The list on the left has one entry per route and viewport, and the panel on the right shows the selected check.

![The Visual tab tints the changed parts of the demo home page pink on a gray head screenshot and boxes each changed region.](assets/report-visual-overlay.png)

A check with changed pixels opens in `Overlay`. Read it in this order:

1. The blue line above the screenshot repeats the sentence from the terminal. The list below it names up to five colors that became another color.
2. The head screenshot is gray, and the changed pixels carry a pink tint at 60% opacity. Text under the tint stays readable, so you can see what the change is.
3. A blue box outlines each changed region. The strip on the right edge shows where the regions are on a long page.

Raise the opacity slider for a solid mask, or select `Mask only` to see the mask without the page.

When the two screenshots differ in size, the report marks the area that only one of them covers. The mobile pricing page below became 157 pixels wider than its 375-pixel viewport. The red dashed line marks the viewport edge, and the amber area is the part that the base screenshot does not have.

![The Visual tab shows the mobile pricing page with a red viewport line and an amber area where the head screenshot is wider than the base screenshot.](assets/report-size-change.png)

| Mode           | Use it to                                                       |
| -------------- | --------------------------------------------------------------- |
| `Overlay`      | Find what changed. Switch the background between head and base. |
| `Slider`       | Drag a divider across the base and head screenshots.            |
| `Side by side` | Read both screenshots at once. The two panes scroll together.   |
| `Blink`        | Flip between base and head in place to catch a one-pixel move.  |
| `Onion`        | Fade the head screenshot over the base screenshot.              |

`Fit` shows the full width and `1:1` shows real pixels. A zoom step keeps the same part of the page in the middle of the stage. In the modes that show the screenshots themselves, a hatch pattern fills the area a smaller screenshot does not cover.

| Key              | Action                                    |
| ---------------- | ----------------------------------------- |
| `J`, `K`         | Next and previous check                   |
| `N`, `Shift`+`N` | Next and previous check that has an issue |
| `1` to `5`       | Visual, Issues, Layout, Console, Network  |
| `[`, `]`         | Previous and next changed region          |
| `+`, `-`, `0`    | Zoom in, zoom out, fit                    |
| `B`, `F`         | Blink mode, full-window comparison        |
| `/`, `S`         | Search routes, hide the check list        |
| `?`              | List every shortcut                       |

With focus on a detail tab or inside its panel, press `1` to `5` to select and focus a tab. Use the arrow keys on the tab strip to move between tabs. A screen reader announces the check or tab that a shortcut or a button brings up. On narrow screens, the counts are below the labels. In the Network tab, read the status codes from top to bottom when the arrow points down.

The shortcut list has a switch that turns single-key shortcuts off. Letter shortcuts also work while a Korean or other non-Latin input method is active. Select a summary count such as `Layout issues` to list only the checks that have that kind of issue. The report follows the system color theme and has a manual toggle. The URL hash keeps the selected check and tab, so a copied address opens the same check. The report also works on a phone-sized screen with touch input.

## Find the cause of a failed check

Select `Failed`, then open `Issues`. In the demo, the mobile pricing page extends to 532 pixels on a 375-pixel viewport. The layout panel identifies the wide banner. The same page has a broken badge image and a request to `/api/plans` that changed from HTTP 200 to 500.

![The Issues tab lists the wide banner, broken image, console messages and API status change for the mobile pricing page.](assets/report-regressions.png)

Use `Layout` or `Console` to separate new issues from ones the base page already had. The `Network` tab also shows endpoint and response key changes. When a tab has focus, use the left and right arrow keys to switch tabs. Home and End select the first and last tabs.

## Choose an output

| Output                                     | What you get                                                                                                                                          |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `report.html`                              | A self-contained viewer. Open this file offline after a comparison.                                                                                   |
| `report.json`                              | The full comparison, with embedded screenshot data.                                                                                                   |
| `images/`                                  | PNG files for each route and viewport. Inspect saves one image. Compare saves base, head and diff images.                                             |
| `--json`                                   | One JSON object on stdout with check results or an error. Image paths replace embedded screenshot data. `nextSteps` lists what to do with the result. |
| `--markdown-out .ui-review-kit/summary.md` | A comparison summary and a table of route checks for a pull request.                                                                                  |

When the screenshots of a comparison add up to more than about 400 MB, `report.html` and `report.json` link to the files in `images/` and do not embed them. The terminal and `nextSteps` say so. Share the whole output directory in that case.

A run replaces the results of the last run in the same directory, and only after it has captured every page. If you press Ctrl+C before that, the earlier results stay. If you press it while the files are written, the run finishes them first and then ends with exit code 130. On Windows, the run waits up to two seconds for a file that another program has open, such as a virus scanner. If the new files cannot be saved, the earlier ones go back. When another program blocks that as well, the error names the folder that holds them.

A script or an AI agent can read the `--json` object without opening any image. `nextSteps` says what to do first, and each check explains itself in `visual.summary`:

```json
{
  "ok": false,
  "exitCode": 1,
  "nextSteps": [
    "Fix the failing check first: /pricing [mobile]. Each check lists its cause under layout, console and network.regressions.",
    "Review /pricing [mobile] via visual.summary and visual.images.diff or get_visual_diff (kind \"overlay\"). Use a visual.regions index for region.",
    "After the fix, rerun the same check in a fresh output directory. Exit code 0 means the policy passed."
  ]
}
```

The example shows three of the fields. The object also has the summary counts, the report paths and one `checks` entry per route and viewport.

Inspect writes screenshots and an image index. Use `--out` to keep separate runs in different directories. The last run replaces the files of an earlier one. A new run removes the PNGs that its previous run wrote for checks that no longer exist. It leaves every other file in `images/` alone. Review page content and console messages before you share a report.

## Compare report history

Keep comparison reports in separate output directories. Pass two or more full `report.json` files in the order you want to compare.

```bash
pnpm exec urk history monday/report.json tuesday/report.json today/report.json
```

Read `history` in argument order. The first entry has a null `delta`. Each later entry compares with the previous one. A match requires the same route, viewport name, width, and height. Check `added` and `removed` first. A new screen size changes coverage. Only matched checks count toward `newVisualChanges` and `clearedVisualChanges`.

The other deltas subtract previous totals from current totals across all checks. Keep the base build, roles, masks, color scheme and thresholds the same, because each of them changes the counts. The command reads each file locally and prints JSON counts without screenshots or URLs. Exit code 0 means the comparison completed, even if a report contains failures. Exit code 2 indicates invalid input. An agent with an MCP connection can call [`compare_history`](agents.md#connect-an-mcp-client) with the same files.

[Back to the guides](../README.md#guides)

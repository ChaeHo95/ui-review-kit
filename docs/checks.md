[ui-review-kit](../README.md) / [Guides](README.md) / Reference

# What the checks measure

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

`audit` makes the last two checks. Its own guide, [Review accessibility and design](audit.md), describes them. This page covers the others.

## Screenshots

Chromium captures the full page at a device scale factor of 1 with the light color scheme. Before the capture, the collector does the following:

- It waits up to three seconds for network idle and for web fonts.
- It loads lazy images and waits up to three seconds for them to decode.
- It jumps animations and transitions to their end state and hides the text caret.
- It pauses each video on its first frame.

Content that a script adds when the page scrolls is missing by default. Add `--scroll-page` to scroll each page to the bottom and back before the capture. The option is off by default because it makes a page that scrolls without end longer. The collector stops after 60 screens and says so in a warning.

Pages render their light theme by default. Add `--color-scheme dark` to ask each page for its dark theme through `prefers-color-scheme`. Both sides of a comparison use the same scheme. The report names it next to the viewports. To review both themes, run once per scheme with a separate `--out` directory. A site that switches themes with a class or a stored preference needs that state set another way, such as `--storage-state`. The `audit` and `scenario` commands accept the same flag and the `colorScheme` config key. The design policy helper has no scheme option.

### Wait until the page is at rest

The base and head pages of a check load at the same time and are compared at the same time after they loaded, so a server that answers later does not change the result. A clock then shows another time on that side. Cover it with `--mask`. Scenario steps can change data that both sides share, so a scenario loads base first and then head. A comparison with `--concurrency 1` also loads one page at a time. Each side then decides alone when it is at rest.

A failed repeat capture leaves the screenshot before it available and adds a stability warning. The collector also reports incomplete link discovery and unreadable JSON objects in `captureWarnings`. These warnings do not change the exit policy.

The collector captures each page again after 250 ms. If the two captures differ, it goes on until two captures in a row match, so a number that counts up or content behind a placeholder is compared in its final state. Layout checks and masks use that state too. When one side of a comparison still moves, both sides capture again. The check uses the first two captures that show both pages at rest at the same time after they loaded. This also holds when a busy computer needs seconds for one capture. Console messages and requests that come after these captures are not part of the check.

A page has three seconds to come to rest. If it still moves then, the check uses its last capture and lists a warning with the position of the moving content, for example an animated image or a canvas drawing. Cover that area with `--mask`, because it differs in every comparison. Content that appears later than the captures is not part of the check. A [scenario](scenarios.md) with a `visible` step waits for it.

### Warnings about a capture

A check lists these warnings under `captureWarnings`:

| Warning                                                   | Meaning                                                                                                   |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `Inner scroll container ... holds Npx`                    | The content scrolls inside a container, and only the visible part is captured.                            |
| `Content changed between two captures ...`                | Something in that rectangle still moves. Mask it.                                                         |
| `The page changed size between two captures ...`          | The page is still loading or moving.                                                                      |
| `Scrolling stopped after 60 screens ...`                  | The page extends past the scroll limit. Check for missing content below it.                               |
| `The page opened N native dialogs ...`                    | An `alert`, `confirm` or `prompt` was dismissed. A confirm or prompt received Cancel.                     |
| `The page opened N new tabs or windows ...`               | Only the original page is captured. Check the new page with its own route.                                |
| `Storage state has N expired cookies ...`                 | The saved sign-in state is stale for this site. Save it again if the page looks signed out.               |
| `Storage state has a sign-in token in localStorage ...`   | The token belongs to another port or name of this host. See [where a state works](auth.md#use-the-state). |
| `Storage state has no cookie or localStorage ...`         | Nothing in the state belongs to this address. Sign in at the host that the check opens.                   |
| `An open dialog (...) extends Npx below the viewport ...` | A fixed dialog is cut off and cannot be scrolled. Check its lowest controls.                              |
| `The main document returned HTTP 404 ...`                 | The address is wrong or the server failed. Both builds can show the same error page, so the check passes. |
| `Requests from the page returned HTTP 401 or 403 ...`     | The page may show a signed-out shell. Check the sign-in state and role.                                   |

A warning that only one side raised starts with `Head only:` or `Base only:`. The terminal summary, the Markdown summary and the report show the same warnings.

A page with a web font request that never completes, or a script that never yields, stops the run with a `Failed to capture` error that names the page. Fonts and text rendering differ between operating systems, so capture base and head on the same machine.

### Count a visual change

Each check carries `visual.summary`, a plain sentence such as `1 region changed: 10,000 px at x=600, y=4000, 100x100.` The terminal summary, the Markdown summary, the `--json` output, MCP results and the Visual tab all show that sentence, so a person and an agent read the same explanation.

The base and head images are saved at their own sizes. The diff image covers the shared canvas, which is the larger width and the larger height. Pixelmatch compares only the area both screenshots cover, with a threshold of `0.1`, and excludes pixels it identifies as anti-aliased. It judges each pixel on its own, so a small step in color passes however large the area is. A second rule covers that case, see [faint color changes](#faint-color-changes). A pixel outside that area counts as changed if exactly one screenshot covers it and no mask hides it. Compare `overlapDiffRatio` with `paddingDiffPixels` to tell whether the shared area changed or the page grew.

The CLI counts a visual change when `diffRatio` exceeds `0.001` (0.1%), or when one dense changed region or the size change covers at least 100 pixels. The second rule catches a broken button on a very tall page. `visual.changeReasons` names the rule that applied: `ratio`, `region` or `size`. A region is dense where a 16-pixel tile holds at least six changed pixels, so stray pixels spread thinly over a large area do not count. `visual.regions` lists up to 50 changed regions in canvas pixels. When most of the difference comes from content that moved up or down, `visual.verticalShift` reports where the moved content starts, the offset, and how little differs after realignment. The shift check excludes masked columns from the pixel count and the ratio. Overlapping masks exclude a column once.

### Faint color changes

A page background from `#ffffff` to `#f3f4f6` or a border that moves by one step of a palette changes many pixels by too little for the threshold. The comparison counts such a change when at least 100 pixels turn from the same color into the same other color, each next to another pixel of that change. A photo that was saved again does not qualify. Some of its color pairs repeat as well, but most of the differences around them do not. The two colors must differ by more than `0.01` on the scale that Pixelmatch uses, and by at least three of 255 levels in one channel, so rounding does not count. The soft edges of a recolored letter and the parts of a gradient where no color repeats count together with the area next to them.

`visual.colorChanges` lists up to five of these changes for weak and strong colors alike, largest first:

```json
[{ "base": "#2563eb", "head": "#1d4ed8", "pixels": 27982 }]
```

Search the styles for the `head` color to find the edit. Content that only moved is not listed, because its colors swap in both directions or go on next to the change. Where moved content is the largest change, the list names recolored areas such as a button, and leaves out lines and text, because the edges of moved letters look the same. When pixels differ but none of them counts, `visual.summary` says so and gives their number.

### Tested edits

The default limits miss some edits that a person would see. This test made one edit at a time to a billing page with eight cards and a table, captured with the desktop viewport on macOS on 2026-12-25:

| Edit                                            | Changed pixels | Counted |
| ----------------------------------------------- | -------------- | ------- |
| Page background from `#ffffff` to `#fafafa`     | 1,452,236      | Yes     |
| Text color from `#111827` to `#1f2937`          | 34,441         | Yes     |
| All borders from `#e5e7eb` to `#d1d5db`         | 26,688         | Yes     |
| Soft shadow of eight cards removed              | 7,630          | Yes     |
| One button from `#2563eb` to `#1d4ed8`          | 3,602          | Yes     |
| Border of one card removed                      | 972            | Yes     |
| One badge from `#dcfce7` to `#bbf7d0`           | 793            | Yes     |
| One button moved by 1 pixel                     | 151            | Yes     |
| One letter of a sentence replaced               | 64             | No      |
| Star icon of 16 pixels removed                  | 62             | No      |
| Status dot of 8 pixels removed                  | 36             | No      |
| Chevron icon of 24 pixels removed               | 16             | No      |
| Corner radius of eight cards from 8 to 4 pixels | 0              | No      |

Lower `--visual-min-region-pixels` when a small edit has to count. With 50, the run also counted the letter and the star, and with 10 the dot and the chevron. The corner radius stayed out at both values, because its 1,464 pixels differ by less than the color threshold. A lower limit also counts smaller unintended differences, so compare the same build with itself first. A value of 0 turns the region rule and the rule for faint colors off.

### Masks

A `--mask` selector hides its elements with a gray box in both screenshots. The comparison ignores the masked rectangles of both sides, so an element that exists on only one side does not count as a change. A selector that is not valid CSS stops the run with an error. `visual.ignoredPixels` reports how many pixels the masks excluded. Masked pixels are left out of `diffRatio` and `overlapDiffRatio`, so a large mask does not dilute a change in the rest of the page.

When both PNG files contain identical bytes, the comparison decodes the image once and produces a transparent diff. The report still counts masked pixels. If the files differ, the comparison checks the pixels. Two encodings of the same image can produce a zero diff.

## Layout and console

A page overflows when the document scroll width exceeds the viewport width. The collector reports up to ten offending selectors. An open dialog is usually fixed and does not widen the document, so the collector also checks `dialog[open]`, `role="dialog"`, `role="alertdialog"` and `aria-modal="true"` elements. It reports dialog content that runs past the right or the left edge of the viewport, unless a box inside the dialog clips or scrolls it. A panel that waits wholly off screen is not reported. A fixed dialog that extends below the viewport with nothing to scroll adds a capture warning, because the report has no layout type for it and the exit code stays the same. It flags a completed image with zero natural width as broken. The finding names the image address without its query string or fragment, so a signed or cache-busting address matches between the two builds. An inline `data:` image is named by its media type.

Console comparisons use normalized message fingerprints. A query string, a line number and [the address of the build itself](#addresses-in-findings) do not count. New errors, uncaught page exceptions and hydration warnings count toward failure. A warning that becomes an error counts as a new error. Ordinary warnings remain available in the report.

### Addresses in findings

Base and head run at two addresses, and pages often write their own address into a message, an image or a request. The comparison leaves that address out, so a known finding matches between the two builds. It covers the host and port of the target URL, the host that a redirect led to, and the folder of a preview such as `/pr-1/`.

The address of any other server counts. If the page of head also fails to reach `127.0.0.1:6379`, that is a new error even when base reports the same error for `127.0.0.1:5432`. Each build can have an API of its own, though. A message with a full URL, such as `http://localhost:4001/users`, therefore matches one message that only base has and that differs in nothing but the server.

## Requests and routes

The collector groups fetch and XHR responses by method and pathname. The folder of a preview does not count. A status change from below 400 to 400 or above counts as a regression. JSON comparisons cover top-level object keys. They skip nested fields and top-level arrays. The collector waits up to three seconds per JSON body for those keys. It compares keys only when every response in the group on both sides yields a JSON object. An empty object has zero keys. If a body takes longer, the collector skips the key comparison for that group and still compares HTTP status codes.

The crawler follows rendered links on the same origin, removes queries and fragments, and skips common static assets. When you list routes, or when base and head have different paths, it stays in the folder that the target names. It never follows a link whose path has a segment such as `logout`, `sign-out`, `delete`, `remove`, `destroy` or `unsubscribe`, so a signed-in crawl does not end its own session or change data. To check such a page, name it in `--routes`. List routes explicitly when a page requires a button click or form submission to reach it.

## Speed

Comparing two pages of the [demo app](development.md) at two screen sizes takes 2.8 seconds on an Apple M3 Pro (median of six runs on 2026-12-25). Version 0.11.0 needed 4.4 seconds for the same pages. The HTML report of this run is 1,350 KiB.

## Limits

- The checks run in Chromium only. Firefox and Safari can render the same page in another way.
- Both versions have to run during the comparison. The tool keeps no approved screenshots from earlier runs.
- Content that never comes to rest, such as an animated image or a canvas, can differ in every run. Cover it with `--mask`.
- JSON responses are compared by their top-level keys. Changes in nested fields are not reported.
- A saved storage state has cookies and `localStorage`, but no `sessionStorage`. Use a header for an app that keeps its token there.
- On Windows, a comparison of a Next.js project with a branch needs `--base-setup-cmd`.

[Previous: Config file](configuration.md) | [All guides](README.md) | [Next: Private data](privacy.md)

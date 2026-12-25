[ui-review-kit](../README.md) / [Guides](README.md) / Check and compare

# Review accessibility and design

`audit` runs axe-core on one page and lists places where the design may need a second look. [Install the CLI and Chromium](getting-started.md#install), then start your app. Replace the URL with the page you want to review.

```bash
pnpm exec urk audit http://localhost:3000/pricing \
  --viewports desktop,mobile --out review/pricing --json
```

Open `review/pricing/audit.html` offline to compare each screenshot with the findings. Agents can read `audit.json` or stdout and open the PNG files in `images/`. Keep screenshots and reports private if the page shows account data.

![The page review of the demo pricing page shows the screenshot next to one color contrast violation, with the rule, its WCAG tags and the selector of the orange badge.](assets/audit-report.png)

This review covers the pricing page of the [demo app](development.md#build-the-live-demo-pages). You can [open it in your browser](https://chaeho95.github.io/ui-review-kit/audit/). axe-core found one color contrast violation on `.eyebrow-badge`, and the warning above the screenshot belongs to an image that did not load.

Use a separate output folder for each run you want to keep. A completed audit replaces the previous reports and removes surplus images listed in the previous audit. If a viewport fails, the previous reports and captures stay in place. On Windows, the audit waits up to two seconds for a file that another program has open. If the new files cannot be saved, the previous ones go back. When another program blocks that as well, the error names the folder that holds them. Check the exit code before you use the reports.

Run `pnpm exec urk audit --help` to check the options. Concurrent audits need separate `--out` directories. A second audit exits with code 2 if the first still owns the directory. If a process stops abruptly, use a fresh folder. Check for an active run and preserve any files you need before you remove a leftover `.audit-in-progress` directory.

An agent with an MCP connection can call [`audit_url`](mcp.md#choose-a-tool) for the same review and see each capture with `get_visual_diff` and `kind: "audit"`.

## Navigate the offline report

Press Tab to focus a screenshot and Page Down to scroll through a long page. Focus a rule and press Enter to expand its affected elements. The rule guide opens online in a new tab. Screenshots, findings and the checklist work offline. Press Space on a checklist item to mark it for the current session.

## Choose a page state

Pass the final URL. The command opens a fresh Chromium context per viewport and waits up to three seconds after load for network idle, fonts and image decoding. The audit requests lazy images already in the document, even below the viewport. A failed image produces a warning. Pages that add content only after a scroll still require a manual check. If the wait expires, check the screenshot and the viewport warning before you rely on the findings. Content can still change later. It rejects HTTP errors, redirects to a different origin or path, and a page whose script never yields. A change to a hash route such as `#/sign-in` adds a warning. A sign-in page can still appear at the same address. Verify the expected account and content in the screenshot.

Use `--storage-state .auth/member.json` for a [test account](auth.md). A state file that is unreadable, empty, cut off or not a saved browser state stops the audit before the browser starts. The `error` text says which of these applies and does not name the file. A state with expired cookies for the audited site adds a `warning` to each viewport and does not change the exit code. Give each role a separate output directory. The defaults are desktop and mobile. Use `--viewports tablet:800x900` to check a custom size.

Add `--header "Name:Value"` for a page that needs a token or a preview header, and repeat the flag for more headers. The browser sends each header with every request of the page, including requests to other origins, so use a short-lived test token. The value stays out of the reports, the output and the error text. It can still appear in your shell history.

Add `--color-scheme dark` to audit the dark theme of a page that follows `prefers-color-scheme`. The axe rules, including color contrast, and the design observations then read the dark styles. Use a separate `--out` directory for each scheme. The audit also reads `colorScheme` from `ui-review-kit.config.json` in the working directory, and the flag overrides the file. `audit.json` records `colorScheme` when you set one. The command ignores every other config key, comparison settings and interaction plans.

## Recover from a failed audit

Read `error` on exit 2. If Chromium is missing, run the versioned install command in that message. Check the viewport syntax or output directory first if the message names either one. For an HTTP or destination error, verify the final page and role in the browser. For a browser launch error, install Chromium. Retry with the same viewport and role.

## Read the accessibility results

The command runs the default [axe-core rules](https://github.com/dequelabs/axe-core/blob/develop/doc/API.md) on each page. Each result records the engine version, rule ID, impact, guidance link, available WCAG tags, affected count and up to ten sample targets per finding. Attribute values in selectors may be masked.

- Fix confirmed violations and repeat the command.
- Review incomplete rules in the browser. Record the result for each affected element.
- Count passed and inapplicable rules separately. Neither count establishes WCAG conformance.

The default policy returns 0 after a successful run. Add `--fail-on accessibility` to return 1 for any violation. Execution errors return 2. Incomplete rules and design observations never trigger a policy failure.

## Review design decisions

| Observation           | When to inspect the screenshot                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Heading scale         | The first visible H1 is at most the font size of the first visible paragraph with at least 80 rendered characters.                         |
| Line spacing          | A paragraph of at least 80 rendered characters has text on at least two lines and has a numeric line height below 1.3 times its font size. |
| Alignment and spacing | Four or more visible list items form a vertical stack and their leading edges or vertical gaps vary by at least 8 CSS pixels.              |

Treat each observation as a prompt. Compare the primary action, visual hierarchy, rhythm and grouping with the design brief and shared components. Record the viewport, evidence, expected result and decision. An intentional indent can explain a difference. The report lists up to 20 observations per viewport and gives no aesthetic score.

## Finish the review in the live app

1. Complete the main task with Tab, Shift+Tab, Enter, Space and Escape. Check focus visibility, dialog focus and focus return.
2. Use a screen reader. Record the browser, device and assistive technology versions. Check names, landmarks, reading order, announcements and error recovery.
3. Check text at 200% zoom, reflow at 320 CSS pixels, touch targets, motion preferences and the meaning of image descriptions.
4. Repeat for each role and for empty, loading, error and expanded states. Save notes separately. The offline checklist has no persistent storage.

Use the [W3C evaluation guidance](https://www.w3.org/WAI/test-evaluate/tools/selecting/) to plan manual tests beyond the automated scan.

[Previous: Read a report](reports.md) | [All guides](README.md) | [Next: Check pages behind a sign-in](auth.md)

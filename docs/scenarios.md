[ui-review-kit](../README.md) / [Guides](README.md) / Check and compare

# Compare screens by role

A guest, a member and an administrator can see three different screens at one address. `scenario` opens the page as each of them, repeats your steps on both versions and compares the result. Use a trusted test environment, because the steps click and type in your app.

## Write a plan

Save this example as `scenario.json`.

```json
{
  "base": "http://127.0.0.1:4173",
  "head": "http://127.0.0.1:4174",
  "route": "/workspace",
  "viewport": "mobile",
  "roles": [
    { "name": "guest", "steps": [{ "action": "visible", "selector": "#sign-in" }] },
    {
      "name": "member",
      "storageState": "../private/member.json",
      "steps": [
        { "action": "visible", "selector": "#workspace" },
        { "action": "click", "selector": "#open-settings" },
        { "action": "visible", "selector": "#member-settings[open]" }
      ]
    }
  ]
}
```

```bash
pnpm exec urk scenario scenario.json --out .ui-review-kit/roles
```

Use unique lowercase role names. The state path is relative to the scenario file and must cover both builds. Omit it for a fresh context. Each of up to 20 roles can run up to 20 ordered steps. Use a unique CSS selector for each step. A step that acts on the page can change application data. Use test accounts and reversible actions.

An app that signs in with a header needs [another field](#sign-in-with-a-header). [Check pages behind a sign-in](auth.md#save-a-sign-in-state) shows how to save a state file.

## Choose the steps

| Step      | Fields              | What it does                                                                                          |
| --------- | ------------------- | ----------------------------------------------------------------------------------------------------- |
| `visible` | `selector`          | Waits until the element is visible.                                                                   |
| `hidden`  | `selector`          | Waits until the element is hidden or absent.                                                          |
| `click`   | `selector`          | Clicks the element.                                                                                   |
| `hover`   | `selector`          | Moves the pointer over the element, for a tooltip or a menu.                                          |
| `fill`    | `selector`, `value` | Types the value into a field. No text output repeats it, but a screenshot shows what the field shows. |
| `press`   | `key`, `selector`   | Presses a key such as `Escape`, `Enter` or `Shift+Tab`. The selector is optional.                     |

To check a dialog, open it with `click`, confirm it with `visible`, then capture it open. To check that it closes, add `press` with `Escape` and a `hidden` step for the dialog. Use `hidden` for a control that a role must not see, such as an administrator button on a member screen. A step that waits for an element covered by an overlay stops with `TIMEOUT`. Close the overlay with an earlier step.

Keep real passwords out of a plan. A `fill` value is stored in the scenario file as plain text.

## Cover several pages and screen sizes

Use `route` and `viewport` (`desktop` or `mobile`) for one screen. To cover more, replace them with lists:

```json
{
  "routes": ["/workspace", "/workspace/billing"],
  "viewports": ["mobile", "tablet:768x1024"]
}
```

A plan accepts up to 20 unique routes and up to 10 viewports with unique names. Each role runs its steps from the start on every route and viewport, one check at a time, so the steps must fit all of them. Put a route that needs other steps in a separate plan. The role still has one folder and one report, with a check for each combination. If one check cannot run, the role exits with code 2 and saves no new report. Its `failure` object names the `route` and `viewport`.

## Sign in with a header

For an app that signs in with a header, map the header to an environment variable:

```json
{
  "name": "member",
  "headerEnv": { "Authorization": "MEMBER_AUTH" },
  "steps": [{ "action": "visible", "selector": "#workspace" }]
}
```

```bash
MEMBER_AUTH="Bearer $TEST_TOKEN" pnpm exec urk scenario scenario.json --out .ui-review-kit/roles
```

The plan contains the name of the variable, never the value. A plain `headers` field is not accepted. If the variable is unset or empty, or its value is not a valid header, the role exits with code 2 before the browser starts, and the error gives the name of the variable. The value stays out of the reports, the output and the error text. The browser sends the header with every request of that role, including requests to other origins, so use a short-lived test token. A plan can name any variable that the process can read. Review a plan from someone else before you run it, and check `base`, `head` and `headerEnv`. For `run_scenario`, set the variable in the environment of the MCP server.

## Read the results

The command prints JSON and saves each completed comparison under its role name. Open `.ui-review-kit/roles/member/report.html` to inspect the member result. The page at `indexHtmlPath`, `index.html` in the output directory, lists the result, the failed checks, the warning count and the status mismatches of every role and links each report. It works offline. Share the whole directory, because the links are relative. If the directory already has an `index.html` from another tool, the command keeps that file and returns `indexWarning`. Check each role's `exitCode` before you use its report. A run error (2) takes precedence over a visual or regression failure (1). All roles must pass for exit code 0. Add `--color-scheme dark` after the output directory to compare every role on the dark theme. The command reads `colorScheme` from the default project config and ignores every other key.

![The scenario results page lists a guest that passed, a viewer that failed because the head build answered with HTTP 200 where 403 was expected, and an admin that failed because 25,433 pixels differ and the page has one layout issue.](assets/scenario-index.png)

These are the [results of the demo app](https://chaeho95.github.io/ui-review-kit/roles/), where each link opens the report of a role. The guest passed. The viewer saw the same access notice on both builds, but head sent it with HTTP 200 where the plan expects 403. The settings dialog of the admin is wider than the phone on head. The [plan and its two state files](https://github.com/chaeho95/ui-review-kit/tree/main/examples/demo-app/roles) are in the repository. A role that could not finish its steps appears as "Not verified" with the step that stopped, and it has no report to open.

A plan that cannot run stops with exit code 2 before a browser starts. The `error` says whether the file is missing, is not valid JSON, with the line when the parser reports one, or breaks a rule. A broken rule names the field, for example `roles[1].expectedStatus: must be from 200 to 299 or 400 to 599`. The text lists up to three fields and repeats no value from the plan.

An agent with an MCP connection can call [`run_scenario`](mcp.md#choose-a-tool) with the path of the plan.

## Expect a refusal

Add `expectedStatus` to a role that must get a certain HTTP status on the page, such as 403 for a member on an administrator route:

```json
{
  "name": "member",
  "storageState": "../private/member.json",
  "expectedStatus": 403,
  "steps": [{ "action": "visible", "selector": "#access-notice" }]
}
```

The command compares this value with the main document on both builds, after redirects and steps. A match removes the HTTP 401 or 403 warning. A different status exits with code 1, even if both screenshots are equal, and `results[].statusMismatches` lists the route, viewport, side, expected and actual status. The saved report marks that check and the whole report as `FAIL`, shows "Policy failed" and names both statuses next to the check. The `summary` in `report.json` still counts the comparison only. Use a value from 200 to 299 or from 400 to 599. The value applies to every route of the plan. It does not see a refusal that the app draws itself on an HTTP 200 page, so keep the `visible` step. An error response without a body cannot be captured and exits with code 2.

## Verify the final screen

End each role with a `visible` step for an element unique to the expected screen. A `hidden` step may follow it. The plan must have a `visible` step after its last `click`, `hover`, `fill` or `press`. Check the starting screen before a click and the result after it. For example, a guest might see a sign-in form, a restricted member an access notice and an administrator a workspace. Use your app's own selectors.

| Result                                   | What to check                                                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Exit 0 or 1 with no final `visible` step | Read `review.checks[].captureWarnings` and compare both screenshots. Add the missing step and rerun the role. |
| Exit 0 or 1 with a final `visible` step  | Check that the element identifies the expected role. A shared navigation bar can appear on several screens.   |
| Exit 2                                   | Mark this attempt as unverified. Skip any report left by a previous run.                                      |

The CLI checks the last `visible` step again just after capture if it ends the plan. If the element disappears, becomes hidden or matches several elements, the report warns you. Check both screenshots before you accept the result. A page can change between the screenshot and the check, and the CLI cannot infer the role from a selector.

If Chromium is missing, the affected roles include the install command in `results[].error`. Run it once in the CLI environment before you retry the plan.

When a step fails, read the role's `failure` object. It gives the build (`side`), one-based `step`, `action`, `reason`, `route`, `viewport` and a recovery `hint`. A timeout can mean that the session expired or the page has changed. Verify a role-specific landmark before the first click. The response omits the selector and browser error text.

For example, a member can reach settings on the base build but return to sign-in on the head build after a click. If step 3 waits for the member settings panel, check for `side: head` and `step: 3`. Confirm the session and selector before you retry. Read the administrator and guest results separately. The plan keeps exit code 2 even if the later roles pass.

[Previous: Check pages behind a sign-in](auth.md) | [All guides](README.md) | [Next: GitHub Actions and CI](ci.md)

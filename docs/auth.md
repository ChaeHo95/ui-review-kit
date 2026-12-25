[ui-review-kit](../README.md) / [Guides](README.md) / Check and compare

# Check pages behind a sign-in

A check opens each page signed out. For a page that needs an account, pass the saved sign-in state of a test account or a header. This works for `inspect`, for both kinds of comparison and for `audit`.

To compare what each role sees after clicks and input, use [a scenario](scenarios.md).

## Save a sign-in state

This command opens a browser window. Sign in with a test account and close the window. Playwright then writes the cookies and the `localStorage` of the session to the file.

```bash
pnpm dlx playwright@1.66.1 open --save-storage=.auth/member.json http://127.0.0.1:3000/sign-in
```

Add `.auth/` to `.gitignore`, because anyone who has the file can use the session until it ends. The [Playwright documentation](https://playwright.dev/docs/auth) shows how a script can save the same file.

## Use the state

```bash
pnpm exec urk inspect http://127.0.0.1:3000/workspace \
  --storage-state .auth/member.json --out .ui-review-kit/member
```

A comparison uses one state for both versions. If they need different states, inspect them separately. Where the state works depends on the place in which the app keeps the session:

| The app keeps the session in | The state works                                                                                             |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- |
| a cookie                     | on every port of the host where you signed in. `localhost` and `127.0.0.1` are two hosts.                   |
| `localStorage`               | only at the address where you signed in, with its port.                                                     |
| IndexedDB, as Firebase does  | only at that address, and only if a script saved it with `context.storageState({ path, indexedDB: true })`. |
| `sessionStorage`             | nowhere, because a state file does not contain it.                                                          |

`--base-ref` opens both versions at `127.0.0.1` on free ports. A cookie works there if you signed in at `127.0.0.1`. A token in `localStorage` does not. For such an app, start both versions yourself, sign in at both addresses in the same browser window, and compare them with `--base` and `--head`. A header can replace the sign-in if the server reads it.

If the state holds nothing for the address of a page, or a token in `localStorage` for another port of the same host, the check lists a warning. Without a valid sign-in, both versions show the same sign-in screen and the comparison passes.

A file that is empty, cut off or not a saved browser state stops the run with `INVALID_ARGS` before the browser starts. An MCP tool returns the same code with a hint to save the state again. The `audit` and `scenario` commands report the same reason in their `error` text without the file path.

A state with expired cookies still loads, and each check lists a warning with the number of expired cookies that apply to the target site. Session cookies and cookies for another site, path or scheme do not count. The warning names no cookie. Look at the screen as well, because an expired cookie does not always sign the page out.

## Send a header

```bash
pnpm exec urk inspect http://127.0.0.1:3000/workspace \
  --header "Authorization: Bearer $TEST_TOKEN" --out .ui-review-kit/member
```

Repeat `--header` for more headers. The browser sends each one with every request of the page, including requests to other origins, so use a short-lived test token. [Private data](privacy.md) explains why the value does not appear in a report.

## Confirm the screen

Check `captureWarnings` and the screenshot even when the policy passes. Two identical sign-in screens can pass a comparison, and a warning alone does not change the exit code.

- A page whose own requests return HTTP 401 or 403 lists a warning, because an expired session often leaves the document at HTTP 200.
- A redirect to another origin or path lists a warning. Hash routes that start with `#/` or `#!/` count as paths, so a move from `#/workspace` to `#/sign-in` triggers it. Ordinary anchors, query strings and a trailing slash do not.
- A main document that answers with HTTP 401 or 403 lists a warning, also when a click in a scenario opened it. The response of an iframe does not.

If you see `Head only` for a member after a click, compare that member's screenshots and check the destination in the new build. A guest who sees the expected screen cannot confirm member access.

## Check one role at a time

A guest might see a sign-in screen, a member an access notice and an administrator a dashboard. Use your project's rules to decide which result is correct, and choose a visible landmark for each expected screen. Then run the same check once for each role with a folder of its own.

```bash
pnpm exec urk inspect http://127.0.0.1:4174 --no-config \
  --routes /workspace --viewports mobile --out .ui-review-kit/guest/first --json

pnpm exec urk --base http://127.0.0.1:4173 --head http://127.0.0.1:4174 \
  --no-config --routes /workspace --viewports mobile,desktop \
  --storage-state .auth/member.json --out .ui-review-kit/member/first --no-open --json
```

`--no-config` keeps a state or header from your config file out of the guest run. Keep role-specific reports private.

## Sections that moved

Links from earlier versions lead here.

- <a id="compare-roles-and-interactions"></a>[Compare screens by role](scenarios.md)
- <a id="expect-a-refusal"></a>[Expect a refusal](scenarios.md#expect-a-refusal)
- <a id="verify-the-final-screen"></a>[Verify the final screen](scenarios.md#verify-the-final-screen)
- <a id="keep-credentials-out-of-reports"></a>[Keep credentials out of reports](privacy.md#keep-credentials-out-of-reports)

[Previous: Review accessibility and design](audit.md) | [All guides](README.md) | [Next: Compare screens by role](scenarios.md)

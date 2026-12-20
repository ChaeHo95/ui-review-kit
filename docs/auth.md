# Compare screens by sign-in state

Review each route with one role at a time. For example, a guest might see a sign-in screen, a member might see an access notice and an administrator might see a dashboard. Use your project's rules to decide which result is correct. Choose a visible landmark for each expected screen.

```bash
pnpm exec ui-review-kit inspect http://127.0.0.1:4174 --no-config \
  --routes /workspace --viewports mobile --out .ui-review-kit/guest/first --json

pnpm exec ui-review-kit --base http://127.0.0.1:4173 --head http://127.0.0.1:4174 \
  --no-config --routes /workspace --viewports mobile,desktop \
  --storage-state "$MEMBER_STATE_FILE" --out .ui-review-kit/member/first --no-open --json
```

Set `MEMBER_STATE_FILE` to the path of an approved Playwright test state outside version control. A comparison uses one state for both builds. If each environment needs its own state, inspect them separately. Keep role-specific reports private.

Check `captureWarnings` and the screenshot even when the policy passes. Version 0.5.0 flags a main document that returns HTTP 401 or 403 and a change of origin or path. It ignores query strings, fragments and a trailing slash in this check. Two identical sign-in screens can pass a comparison. A warning alone does not change the exit code.

[Back to the guides](../README.md#guides)

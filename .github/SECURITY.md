# Security policy

## Report a vulnerability

Use the [private report form](https://github.com/chaeho95/ui-review-kit/security/advisories/new) on GitHub. Only you and the maintainer can read the report, and it becomes public after a fixed version is out. Do not open a public issue for a vulnerability.

A useful report has the output of `urk --version`, your operating system, the smallest page, config file or command that shows the problem, and what an attacker gains from it. Leave out real tokens, saved sign-in states and screenshots of private pages.

## Supported versions

A fix goes into a new release. Earlier versions do not get one, so update to the latest version on [npm](https://www.npmjs.com/package/ui-review-kit).

## What counts as a vulnerability

`ui-review-kit` opens the pages that you name and runs the commands in `--serve-cmd` and `--base-setup-cmd`. A person who can choose these already controls the computer, so that alone is not a vulnerability. These are examples of one:

- A header value, a cookie, a password or the value of a `fill` step appears in a report, a file name or an error.
- A page under review runs a command or writes a file outside the output folder.
- A page under review runs a script when somebody opens the report.
- `urk mcp-http` answers a request without the token or a request from a web page.

[Private data](https://github.com/chaeho95/ui-review-kit/blob/main/docs/privacy.md) lists what a report contains on purpose, such as screenshots and console messages.

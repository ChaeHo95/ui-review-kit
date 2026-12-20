# Choose a version

| Task                                                | npm 0.4.0                                             | npm 0.5.1                                                                  |
| --------------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------- |
| Inspect, compare, use Git or run the four MCP tools | Available                                             | Available                                                                  |
| Read MCP check results                              | Read `ok` and `checks`. Reuse the `out` you supplied. | Also read `exitCode`, `nextSteps` and the absolute `out`.                  |
| Review a signed-in page                             | Check the screenshot against the expected screen.     | Also check warnings for HTTP 401, HTTP 403 and a different destination.    |
| Trace design tokens and JSX imports                 | Requires a separate source checkout.                  | [Install the bundled guide and helper](agents.md#install-the-agent-guide). |

Version 0.5.1 fixes JSX import matches, mixed-case CSS functions, linked helper scripts, and the selected route after a window resize.

To upgrade a project from 0.4.0 or 0.5.0, run `pnpm add -D ui-review-kit@0.5.1`. Restart your MCP client and refresh any local copy of the agent guide. The [0.4.0 README](https://github.com/chaeho95/ui-review-kit/blob/v0.4.0/README.md) covers the previous release.

## Upgrade from 0.3

Version 0.4 counts a dense region or a size change of at least 100 pixels as a visual change. With `--fail-on visual`, a small change on a tall page can now exit 1. Set `--visual-min-region-pixels 0` to use the ratio rule alone. The ratio excludes masked pixels.

Base and head PNGs now keep their original dimensions. Use the diff image dimensions for the comparison canvas. Each page gets a second capture to detect movement, so allow extra time in CI.

[Back to the guides](../README.md#guides)

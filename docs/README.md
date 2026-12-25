# Guides

Start with [Get started](getting-started.md). It takes you from the installation to a comparison of your changes with `main`. The other guides stand alone, and the links at the end of each page lead through them in this order.

## Start

| Guide                             | What you find there                                                                       |
| --------------------------------- | ----------------------------------------------------------------------------------------- |
| [Get started](getting-started.md) | Install the tool, check one page, compare your changes with `main` and save your settings |

## Check and compare

| Guide                                       | What you find there                                                                                |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [Compare two versions](compare.md)          | Compare with a Git branch or between two servers, and choose pages, sizes and what fails a run     |
| [Read a report](reports.md)                 | Find what changed and why a check failed, use the output files and compare saved reports over time |
| [Review accessibility and design](audit.md) | Check one page with axe-core and look at its headings, line spacing and lists                      |
| [Check pages behind a sign-in](auth.md)     | Save a sign-in state or send a header, and confirm that the right screen opened                    |
| [Compare screens by role](scenarios.md)     | Repeat clicks and input as a guest, a member or an administrator on both versions                  |

## Automate

| Guide                                                    | What you find there                                                                           |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [GitHub Actions and CI](ci.md)                           | Compare each pull request with its base branch and post the result as a comment               |
| [Review with an AI agent](agents.md)                     | Write a prompt, install the guide for agents and check what the agent did                     |
| [MCP server](mcp.md)                                     | Connect a client, choose a tool, see which clients ask before a call and share a saved report |
| [Check design tokens and components](design-evidence.md) | Trace colors and controls to their source and check them against a policy                     |

## Reference

| Guide                                 | What you find there                                                           |
| ------------------------------------- | ----------------------------------------------------------------------------- |
| [Commands and options](cli.md)        | Every command, option and exit code                                           |
| [Config file](configuration.md)       | Every key of `ui-review-kit.config.json`                                      |
| [What the checks measure](checks.md)  | The rules and limits for pixels, layout, console messages, requests and speed |
| [Private data](privacy.md)            | What a report contains and what stays out of it                               |
| [Troubleshooting](troubleshooting.md) | Error codes, servers that do not start and results that you did not expect    |

## Project

| Guide                         | What you find there                                  |
| ----------------------------- | ---------------------------------------------------- |
| [Upgrade notes](upgrading.md) | What changed in each version and what to do about it |
| [Development](development.md) | Run the demo and the tests, and send a change        |

[ui-review-kit](../README.md) / [Guides](README.md) / Reference

# Private data

The CLI needs no account and sends no usage data. It opens the addresses that you name and writes the results to the output folder. The GitHub action also uploads them as an artifact of your workflow, unless you set `upload-artifact: 'false'`.

## What a report contains

| Data                                                                          | In the results                                                             |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| The page as it looks                                                          | Yes, as screenshots, with everything that the account of the check can see |
| Console messages                                                              | Yes, as the page wrote them                                                |
| Addresses and query strings of your routes                                    | Yes                                                                        |
| Method, path and status of requests, and the top-level keys of JSON responses | Yes, without query strings and values                                      |
| A user name and password in front of the host of a URL                        | No                                                                         |
| Header values                                                                 | No                                                                         |
| The contents of a storage state file                                          | No                                                                         |
| The value of a `fill` step                                                    | Not as text, but the screenshot shows what the field shows                 |

## Keep credentials out of reports

A target URL can carry a user name and password, in the form `http://USER:PASSWORD@HOST`. The browser signs in to that origin with them. Reports, image names, error messages and tool responses show the address without them. Values from `--header` and the contents of a `--storage-state` file stay out of every output as well. An error about a wrong argument or config file names the flag or field. It repeats the value only when that is an address without its sign-in, the path of a file, or a short word or number such as `tablet` or `30s`. A header without quotes therefore does not end up in a CI log. The `audit` command does not accept a URL with credentials.

Reports copy console messages and route query strings as the page and the command wrote them. Keep secrets out of both.

## Before you share a report

1. Use a test account for pages behind a sign-in. Screenshots can include whatever that account sees.
2. Look through the screenshots and console messages.
3. Keep sign-in state files outside version control. Anyone who has such a file can use the session.
4. In GitHub Actions, everyone who can read the repository can download the artifact. In a public repository, set `upload-artifact: 'false'` for private pages.

[`urk mcp-http`](mcp.md#share-a-read-only-report) shares one report with an MCP client. It listens on your own computer only and asks for a token.

[Previous: What the checks measure](checks.md) | [All guides](README.md) | [Next: Troubleshooting](troubleshooting.md)

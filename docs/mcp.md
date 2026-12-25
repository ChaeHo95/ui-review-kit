[ui-review-kit](../README.md) / [Guides](README.md) / Automate

# MCP server

`urk mcp` starts a local server for the [Model Context Protocol](https://modelcontextprotocol.io/). An AI agent can then run the checks as tools, read the findings as JSON and look at the screenshots. `compare_git_ref` runs shell commands and `run_scenario` acts in your app, so see [which clients ask first](#approval-prompts) before you register the server.

## Connect a client

Most clients read an entry like this one.

```json
{
  "mcpServers": {
    "ui-review-kit": {
      "command": "pnpm",
      "args": ["dlx", "ui-review-kit@0.12.3", "mcp"]
    }
  }
}
```

In Claude Code, run `claude mcp add ui-review-kit -- pnpm dlx ui-review-kit@0.12.3 mcp`. In Codex, replace `claude` with `codex`. The server reserves stdout for JSON-RPC and sends diagnostics to stderr.

### Use the version of your project

Use the project installation when possible. Run `pnpm add -D ui-review-kit@0.12.3` and install Chromium before the first check. Confirm that `pnpm exec urk --version` prints `v0.12.3`. Restart the client after an upgrade. From the project root, register one local stdio server in your chosen client. For a client that reads an `mcpServers` file, `pnpm exec urk init --mcp` prints the entry with absolute paths.

```bash
# Antigravity CLI
agy mcp add ui-review-kit "$(node -p 'process.execPath')" "$(node -p "require('node:path').resolve('node_modules/ui-review-kit/dist/index.js')")" mcp
agy mcp list

# Codex CLI
codex mcp add ui-review-kit -- "$(node -p 'process.execPath')" "$(node -p "require('node:path').resolve('node_modules/ui-review-kit/dist/index.js')")" mcp
codex mcp get ui-review-kit

# Claude Code
claude mcp add ui-review-kit -- "$(node -p 'process.execPath')" "$(node -p "require('node:path').resolve('node_modules/ui-review-kit/dist/index.js')")" mcp
claude mcp get ui-review-kit
```

Check the command and arguments in Codex, the connection status in Claude Code or the enabled state in Antigravity CLI. Start a new session and ask the agent to run `inspect_url` against your local server. Ask for the route, viewport, capture warnings and screenshot path. This first check confirms the agent can reach Chromium and read the result.

### Connect a desktop client

For a desktop client that launches outside the project, use absolute paths. Run `node -p "process.execPath"` and `node -p "require('node:path').resolve('node_modules/ui-review-kit/dist/index.js')"` in the project root. Use the first path as `command` and the second as the first argument, followed by `"mcp"`. Set an absolute `out` and pass the repository path as `cwd` to `compare_git_ref`. Check that the client lists the seven tools below.

These desktop clients ran the first four tools against version 0.7.18 on macOS. `audit_url`, `run_scenario` and `compare_history` are newer. The Codex program inside the ChatGPT app ran all seven tools of version 0.12.0, without the window of the app. On 2026-12-25 Claude 20.3155.1, Antigravity 2.43.1 and ChatGPT 26.1218.51550 started version 0.12.1 after the same registration, and Claude ran `compare_git_ref` and `run_scenario` with it. Other clients and operating systems are untested.

| Desktop client    | Version       | How to register the server                                            |
| ----------------- | ------------- | --------------------------------------------------------------------- |
| Claude            | 19.39161.7    | Add the server under `mcpServers` in `claude_desktop_config.json`.    |
| Antigravity       | 2.42.0        | Run `agy mcp add`. The app reads the same configuration as the CLI.   |
| ChatGPT for macOS | 26.1215.61830 | Run `codex mcp add`. The app reads the same configuration as the CLI. |

Quit and reopen the client after you register or remove the server. Give the agent an absolute `out` for each run. An agent cannot see whether its client showed an approval prompt, so confirm the tool calls in the client yourself.

## Choose a tool

| Tool              | When to call it                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------ |
| `inspect_url`     | Check one `url` and read the screenshot paths.                                                         |
| `compare_urls`    | Compare `baseUrl` with `headUrl` and save both reports.                                                |
| `compare_git_ref` | Run `serveCmd` in two checkouts. The default `baseRef` is `main`.                                      |
| `get_visual_diff` | Fetch one saved PNG as an image block. Use the same `out`, `route` and viewport name as the check.     |
| `audit_url`       | Check accessibility and design on one `url`. See a capture with `get_visual_diff` and `kind: "audit"`. |
| `run_scenario`    | Compare roles after ordered steps from a saved `plan` file.                                            |
| `compare_history` | Count what changed between saved `reports` over time.                                                  |

`audit_url` takes one final `url` and follows the [page review guide](audit.md). `failOn: "accessibility"` sets `ok` to false for a confirmed violation. `run_scenario` takes the path of a [scenario plan](scenarios.md) and returns one entry per role. Use the `out` of that role with `get_visual_diff` and give the reviewer `indexHtmlPath`, which links every role report. An exit code of 2 in the result means that at least one role was not verified, while the other roles keep their evidence. Neither tool reads `ui-review-kit.config.json`.

`compare_history` takes `reports`, two or more paths of `report.json` files from comparisons, oldest first. It returns the JSON of the [history command](reports.md#compare-report-history) with `nextSteps`, and it opens no browser.

## See a screenshot

The check tools save PNG files and return their paths. To look at one, an agent calls `get_visual_diff` with the `out`, the `route` and the viewport name of the check. For `tablet:768x1024`, the name is `tablet`.

```json
{ "route": "/pricing", "viewport": "mobile", "kind": "overlay", "out": ".ui-review-kit" }
```

| `kind`         | Image                                                                                                                                        |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `overlay`      | The changed pixels, a box around each region and an amber wash over a size change on a faded head screenshot. Start with this one.           |
| `diff`         | The changed pixels as a transparent mask                                                                                                     |
| `base`, `head` | The two screenshots of a comparison                                                                                                          |
| `inspect`      | The screenshot of `inspect_url`                                                                                                              |
| `audit`        | The screenshot of `audit_url`, with `kind: "audit"`. Set `route` to the path and query of the audited `url`, for example `/pricing?plan=pro` |

Add `"region": 0` to crop an image of a comparison to one changed region at full resolution. `"region": "size"` crops it to the area that only one screenshot covers after the page grew or shrank. The response metadata lists the regions and that area.

Keep the JSON indexes in the images directory with the PNGs. Each index maps the latest run of its kind to its image files.

## Read the result

Every tool except `get_visual_diff` declares an `outputSchema` and returns its JSON twice: as `structuredContent` and as the text block that earlier versions returned. The schema names the main fields and allows others, so read it as a minimum. An error result has the text block only.

Read the [agent guide](https://github.com/chaeho95/ui-review-kit/blob/v0.12.3/SKILL.md) for the repair loop and error codes.

## Tool annotations

Each tool states all four MCP annotation hints, so a client does not fall back to a default. A client can use them to decide when to ask for approval.

| Tool                                       | `readOnlyHint` | `destructiveHint` | `idempotentHint` | `openWorldHint` |
| ------------------------------------------ | -------------- | ----------------- | ---------------- | --------------- |
| `inspect_url`, `compare_urls`, `audit_url` | `false`        | `false`           | `false`          | `true`          |
| `run_scenario`                             | `false`        | `true`            | `false`          | `true`          |
| `compare_git_ref`                          | `false`        | `true`            | `false`          | `true`          |
| `get_visual_diff`, `compare_history`       | `true`         | `false`           | `true`           | `false`         |
| `get_review_summary` (`mcp-http` only)     | `true`         | `false`           | `true`           | `false`         |

The five check tools open the target pages and write a report and images to the `out` directory. A second call replaces the files of the earlier run in the same `out`. `inspect_url`, `compare_urls` and `audit_url` only open URLs that already run, and they edit neither the source files nor the Git work tree.

`compare_git_ref` runs `serveCmd` and `baseSetupCmd` in a shell, and those commands can change anything your user account can. It declares `destructiveHint: true` so that a client asks for approval before the call. The hint does not block a command, and each client decides how to use it. Review the commands as you would in a terminal.

`run_scenario` declares `destructiveHint: true` too, because its steps click and type in the target app and can change or delete data. Read the plan before you approve the call and use test accounts. `get_visual_diff` reads one saved image and `compare_history` reads saved reports.

The [shared report server](#share-a-read-only-report) has two tools, `get_review_summary` and its own `get_visual_diff`. Both read the saved report and declare the same four read-only hints.

## Approval prompts

These clients ran on macOS on 2026-12-25, Codex and Claude Code against version 0.12.0 and the others against 0.12.1. The five check tools are all tools except `get_visual_diff` and `compare_history`. In the windows of the desktop apps, Antigravity and Claude got only `compare_git_ref` and `run_scenario`, and ChatGPT got only `compare_git_ref`.

| Client                                                                                | Asked before                                                                              | Ran without asking                   |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------ |
| Codex CLI 0.180.0, `approval_policy = "on-request"`                                   | The five check tools                                                                      | `get_visual_diff`, `compare_history` |
| Codex inside ChatGPT for macOS 26.1218.51550, same policy                             | The five check tools                                                                      | `get_visual_diff`, `compare_history` |
| ChatGPT for macOS 26.1218.51550, permission `Ask for approval`                        | `compare_git_ref`                                                                         | None                                 |
| Claude Code 2.1.357, permission mode `default`                                        | `inspect_url`, `compare_git_ref`, `run_scenario`, `get_visual_diff` and `compare_history` | None                                 |
| Antigravity CLI 1.6.4, auto mode                                                      | The five check tools                                                                      | `get_visual_diff`, `compare_history` |
| Antigravity CLI 1.6.4, default mode                                                   | `compare_git_ref`, `run_scenario`, `get_visual_diff` and `compare_history`                | None                                 |
| Antigravity for macOS 2.43.1, auto mode                                               | `compare_git_ref`, `run_scenario`                                                         | None                                 |
| Claude for macOS 20.3155.1, manual permission mode                                    | `compare_git_ref`, `run_scenario`                                                         | None                                 |
| Claude for macOS 20.3155.1, automatic permission mode                                 | None                                                                                      | `compare_git_ref`, `run_scenario`    |
| Codex CLI 0.180.0, `approval_policy = "never"`, `sandbox_mode = "danger-full-access"` | None                                                                                      | `compare_git_ref`, `run_scenario`    |

The last two rows show that a hint does not stop a client with such a setting. It starts `serveCmd` or the steps of a plan at once, so check the approval setting of your client before you give an agent these tools.

The request in Codex holds every argument, so you can read `serveCmd` before you accept. For `run_scenario` it holds only the path of the plan. Open the file to see the steps. Codex can remember an approval for the session or for good. Approve `compare_git_ref` one call at a time, because the next call can hold another command.

The question in Antigravity CLI names only the server and the tool. Press `ctrl+o` to read `serveCmd` and the other arguments before you answer. The windows of Antigravity, Claude and ChatGPT show them with the question.

In Claude and ChatGPT the permission menu of the chat decides whether you get the question. Choose the manual mode in Claude and `Ask for approval` in ChatGPT. Claude keeps the last choice for a new chat.

If you refuse, the agent gets an error such as `user rejected MCP tool call`, and the check stays unverified. Antigravity CLI ends the turn and waits for your next message.

## Handle large screenshots

The stdio server limits each image response to 10 MiB (10485760 bytes). This includes the encoded PNG, metadata and JSON-RPC envelope. If the image exceeds the limit, the tool returns a text error and keeps the connection open. Request a smaller region from `visual.regions` or open the report locally. For an inspection, open the saved PNG.

If your client accepts larger frames, set `UI_REVIEW_KIT_MCP_MAX_IMAGE_FRAME_BYTES` in the server environment to a positive integer within the client's limit. For example, use `33554432` for a client configured for 32 MiB. Restart the server after a change. This setting controls image responses over stdio only.

## Retry a failed tool call

For `BROWSER_MISSING`, run the command in `hint` on the machine that runs the MCP server. It matches the installed Playwright version. Retry the same call after Chromium installs.

If the client rejects an argument, check the tool schema. For a tool error, read the first text block for `code`, `message` and `hint`. Correct the cause and repeat one route at one viewport before you expand the check.

For `compare_git_ref`, verify `cwd`, `serveCmd` and `readyPath` first. The server startup limit is `readyTimeout` (30000 ms). Each page has a separate `timeout` (15000 ms). Allow enough time in the client for setup, startup and all captures. If the client stops waiting, confirm the previous run has finished before you reuse its output directory.

[Troubleshooting](troubleshooting.md) lists every error code with its cause.

## Share a read-only report

Choose a trusted comparison report and inspect the screenshots and route names before you share them. Set `UI_REVIEW_KIT_MCP_TOKEN` in the server environment with a fresh random secret from your secret manager. Use 32 to 256 printable ASCII characters without spaces. Keep it out of command arguments, source files, and chat.

```bash
pnpm exec urk mcp-http .ui-review-kit/report.json --port 8765
```

Connect a native [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) MCP client to `http://127.0.0.1:8765/mcp`. Configure bearer authentication in the client with the same secret. For another machine, use an authenticated private tunnel that forwards the same loopback address and port. Keep the endpoint off the public network. The server accepts POST requests without a browser Origin header.

Call `get_review_summary` for counts and zero-based check indexes. Pass `{"index":0,"kind":"diff"}` to `get_visual_diff` for the first image. Choose `base`, `head`, or `diff`. The server keeps one snapshot in memory. Restart it to load another report or rotate the token. Stop it with Ctrl+C. Both tools declare [read-only hints](#tool-annotations). Use stdio for live comparisons and Git commands.

[Previous: Review with an AI agent](agents.md) | [All guides](README.md) | [Next: Check design tokens and components](design-evidence.md)

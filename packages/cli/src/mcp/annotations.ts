import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';

/**
 * Hints that tell a client how to ask for approval. Each of the four hints is stated, because a
 * hint left out takes its default from the protocol, and the default for `destructiveHint` is
 * true.
 *
 * There are four levels. A tool added later picks the one that matches what it does:
 * - `SAVED_IMAGE_TOOL` only reads files that an earlier run saved.
 * - `CHECK_TOOL` opens URLs that already run. An audit fits here.
 * - `INTERACTION_CHECK_TOOL` clicks and types in the target app.
 * - `COMMAND_CHECK_TOOL` runs shell commands that the caller passes.
 */

/** Reads a saved PNG or the summary of a saved report. The `mcp-http` tools use it too. */
export const SAVED_IMAGE_TOOL: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

/** Opens running pages and writes a report and images to the `out` directory of the run. */
export const CHECK_TOOL: ToolAnnotations = {
  readOnlyHint: false,
  // The tool adds files under `out` and edits neither the source files nor the Git work tree.
  destructiveHint: false,
  // A second call loads the pages again and replaces the earlier files in the same `out`.
  idempotentHint: false,
  openWorldHint: true,
};

/** Runs the steps of a scenario plan in the target app, then compares the screens. */
export const INTERACTION_CHECK_TOOL: ToolAnnotations = {
  readOnlyHint: false,
  // A click or a submitted form can change or delete application data.
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};

/** Runs `serveCmd` and `baseSetupCmd` in a shell, then checks the pages they serve. */
export const COMMAND_CHECK_TOOL: ToolAnnotations = {
  readOnlyHint: false,
  // The commands come from the caller and can change anything the user can, so a client that
  // skips approval for nondestructive tools must still ask before this one.
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};

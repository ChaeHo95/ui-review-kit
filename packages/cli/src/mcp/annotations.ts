import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';

/**
 * Hints that tell a client how to ask for approval. Each of the four hints is stated, because a
 * hint left out takes its default from the protocol, and the default for `destructiveHint` is
 * true.
 *
 * A tool added later, such as an audit or a scenario, picks its own values. A scenario clicks
 * and types in the target app and can change its data, so it must not reuse `CHECK_TOOL` without
 * a review of `destructiveHint`.
 */

/** Opens the target pages and writes a report and images to the `out` directory of the run. */
export const CHECK_TOOL: ToolAnnotations = {
  readOnlyHint: false,
  // The tool adds files under `out` and edits neither the source files nor the Git work tree.
  destructiveHint: false,
  // A second call loads the pages again and replaces the earlier files in the same `out`.
  idempotentHint: false,
  openWorldHint: true,
};

/** Reads one saved PNG from an earlier run. */
export const SAVED_IMAGE_TOOL: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

import type { runInspect, runReview } from '@ui-review-kit/core';
import type { withGitWorktreeServers } from '../git-worktree.js';

export type McpServerDeps = {
  maxImageFrameBytes?: number;
  cwd?: string;
  templatePath?: string;
  version?: string;
  runInspectFn?: typeof runInspect;
  runReviewFn?: typeof runReview;
  withGitWorktreeServersFn?: typeof withGitWorktreeServers;
};

/** What every tool handler shares: the resolved runners and the output directory lock. */
export type McpToolContext = {
  cwd: string;
  deps: McpServerDeps;
  executeInspect: typeof runInspect;
  executeReview: typeof runReview;
  executeWorktreeServers: typeof withGitWorktreeServers;
  reserveOutput: (dir: string) => () => void;
};

export const DEFAULT_OUT_DIR = '.ui-review-kit';

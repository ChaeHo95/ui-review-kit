import type { ViewportPreset } from '@ui-review-kit/core';
import type { FailOnMode, InspectFailOnMode } from '../config.js';

export type ParsedRunArgs = {
  kind: 'run';
  baseUrl: string;
  headUrl: string;
  /** Without it, the URLs name the page. */
  routes?: string[];
  /** A sentence for the user about these options. */
  notice?: string;
  crawl?: boolean;
  scrollPage?: boolean;
  colorScheme?: 'light' | 'dark';
  maxRoutes?: number;
  viewports: ViewportPreset[];
  outDir: string;
  markdownOut?: string;
  failOn: FailOnMode;
  open: boolean;
  timeoutMs: number;
  json: boolean;
  mask?: string[];
  storageState?: string;
  headers?: Record<string, string>;
  concurrency?: number;
  visualMinRegionPixels?: number;
};

export type ParsedGitRefArgs = {
  kind: 'git-ref';
  baseRef: string;
  serveCmd: string;
  baseSetupCmd?: string;
  readyPath: string;
  readyTimeoutMs: number;
  routes: string[];
  crawl?: boolean;
  scrollPage?: boolean;
  colorScheme?: 'light' | 'dark';
  maxRoutes?: number;
  viewports: ViewportPreset[];
  outDir: string;
  markdownOut?: string;
  failOn: FailOnMode;
  open: boolean;
  timeoutMs: number;
  json: boolean;
  mask?: string[];
  storageState?: string;
  headers?: Record<string, string>;
  concurrency?: number;
  visualMinRegionPixels?: number;
};

export type ParsedInspectArgs = {
  kind: 'inspect';
  url: string;
  /** Without it, the URL names the page. */
  routes?: string[];
  /** A sentence for the user about these options. */
  notice?: string;
  crawl?: boolean;
  scrollPage?: boolean;
  colorScheme?: 'light' | 'dark';
  maxRoutes?: number;
  viewports: ViewportPreset[];
  outDir: string;
  failOn: InspectFailOnMode;
  timeoutMs: number;
  json: boolean;
  mask?: string[];
  storageState?: string;
  headers?: Record<string, string>;
  concurrency: number;
};

export type ParsedCliArgs =
  | { kind: 'help' }
  | { kind: 'version' }
  | { kind: 'mcp' }
  | ParsedRunArgs
  | ParsedGitRefArgs
  | ParsedInspectArgs;

export type ParseArgsEnv = {
  isCI?: boolean;
  isTTY?: boolean;
  cwd?: string;
  /** Environment variables for `headerEnv` in a scenario plan. The default is process.env. */
  variables?: Record<string, string | undefined>;
};

export class CliUsageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CliUsageError';
  }
}

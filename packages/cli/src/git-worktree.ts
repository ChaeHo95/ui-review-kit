import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { normalizeRoute, resolveRouteUrl, type ReviewReport } from '@ui-review-kit/core';
import { copyIgnoredFiles, installPackages, ownerOf } from './base-packages.js';
import { retryBusy } from './busy-files.js';
import { STOP_SIGNALS } from './stop-signals.js';

export const DEFAULT_READY_PATH = '/';
export const DEFAULT_READY_TIMEOUT_MS = 30000;

const MAX_LOG_TAIL_CHARS = 3000;
const DEPENDENCY_ERROR_PATTERN =
  /Cannot find module|ERR_MODULE_NOT_FOUND|Cannot find package|command not found|not recognized as an internal or external command|MODULE_NOT_FOUND/i;

export class ServerStartError extends Error {
  readonly hint: string;

  constructor(message: string, hint: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ServerStartError';
    this.hint = hint;
  }
}

export type GitWorktreeCompareOptions = {
  cwd: string;
  baseRef: string;
  serveCmd: string;
  baseSetupCmd?: string;
  readyPath?: string;
  readyTimeoutMs?: number;
  /** Receives a problem that does not change the result. The default writes it to stderr. */
  warn?: (message: string) => void;
};

export type RunningWorktreeServers = {
  baseUrl: string;
  headUrl: string;
  baseRef: string;
  baseCommit: string;
  worktreeDir: string;
  /** What the reader of the report has to know about the base checkout. */
  warnings?: string[];
};

function appendTail(current: string, chunk: string): string {
  const combined = current + chunk;
  if (combined.length <= MAX_LOG_TAIL_CHARS) {
    return combined;
  }
  return combined.slice(combined.length - MAX_LOG_TAIL_CHARS);
}

/**
 * Git tells the hooks of a linked worktree which repository they belong to. With these variables,
 * a Git command in any other directory still reads and changes that repository, so they must not
 * reach the temporary worktree. Variables that only configure Git stay.
 */
const REPOSITORY_VARIABLES = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_COMMON_DIR',
  'GIT_INDEX_FILE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_PREFIX',
];

function childEnvironment(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !REPOSITORY_VARIABLES.includes(name)),
  );
}

function runGitCommand(
  args: string[],
  cwd: string,
): { status: number; stdout: string; stderr: string } {
  const result = spawnSync('git', args, {
    cwd,
    env: childEnvironment(),
    encoding: 'utf8',
    // The list of the changed files of a large repository can be longer than the default of 1 MiB.
    maxBuffer: Number.POSITIVE_INFINITY,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (result.error && existsSync(cwd)) {
    throw new ServerStartError(
      `Git could not be started: ${result.error.message}.`,
      'Install Git and make sure that it is in PATH, or pass explicit --base and --head URLs.',
      { cause: result.error },
    );
  }
  return {
    status: result.status ?? 1,
    stdout: (result.stdout ?? '').trim(),
    stderr: (result.stderr ?? '').trim(),
  };
}

function bindFreePort(): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Failed to allocate a free local TCP port.')));
        return;
      }
      resolve({
        port: address.port,
        close: () =>
          new Promise<void>((closeResolve) => {
            server.close(() => closeResolve());
          }),
      });
    });
  });
}

export async function allocatePortPair(): Promise<[number, number]> {
  const first = await bindFreePort();
  try {
    const second = await bindFreePort();
    const ports: [number, number] = [first.port, second.port];
    await Promise.all([first.close(), second.close()]);
    return ports;
  } catch (error) {
    await first.close();
    throw error;
  }
}

async function runShellCommand(
  command: string,
  cwd: string,
  timeoutMs: number,
  onSpawn: (child: ChildProcess) => void,
): Promise<{ status: number; stderr: string; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      detached: process.platform !== 'win32',
      env: childEnvironment(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    onSpawn(child);
    let stdoutTail = '';
    let stderrTail = '';
    let settled = false;

    child.stdout?.on('data', (chunk: Buffer | string) => {
      stdoutTail = appendTail(stdoutTail, String(chunk));
    });
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderrTail = appendTail(stderrTail, String(chunk));
    });

    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      void killProcessTree(child).finally(() => {
        reject(
          new ServerStartError(
            `Base setup command timed out after ${timeoutMs}ms.`,
            'Increase --ready-timeout or simplify --base-setup-cmd.',
          ),
        );
      });
    }, timeoutMs);

    child.on('error', (error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      reject(error);
    });

    child.on('close', (code) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve({ status: code ?? 1, stdout: stdoutTail.trim(), stderr: stderrTail.trim() });
    });
  });
}

type ManagedServer = {
  label: 'base' | 'head';
  child: ChildProcess;
  url: string;
  getStderrTail: () => string;
  getExitInfo: () => { exited: boolean; code: number | null; signal: NodeJS.Signals | null };
};

function startServerProcess(
  label: 'base' | 'head',
  serveCmd: string,
  cwd: string,
  port: number,
  env: NodeJS.ProcessEnv = {},
): ManagedServer {
  const expandedCmd = serveCmd.replaceAll('{port}', String(port));
  const child = spawn(expandedCmd, {
    cwd,
    shell: true,
    detached: process.platform !== 'win32',
    env: { ...childEnvironment(), ...env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdoutTail = '';
  let stderrTail = '';
  let exited = false;
  let exitCode: number | null = null;
  let exitSignal: NodeJS.Signals | null = null;

  // Drain stdout/stderr into bounded buffers so child output never blocks or leaks to MCP stdout.
  child.stdout?.on('data', (chunk: Buffer | string) => {
    stdoutTail = appendTail(stdoutTail, String(chunk));
  });
  child.stderr?.on('data', (chunk: Buffer | string) => {
    stderrTail = appendTail(stderrTail, String(chunk));
  });
  child.on('exit', (code, signal) => {
    exited = true;
    exitCode = code;
    exitSignal = signal;
  });

  return {
    label,
    child,
    url: `http://127.0.0.1:${port}`,
    getStderrTail: () => stderrTail.trim() || stdoutTail.trim(),
    getExitInfo: () => ({ exited, code: exitCode, signal: exitSignal }),
  };
}

/** Stops a process and its children without waiting, for a process that is about to end. */
function killProcessTreeNow(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    // The process group has already ended.
  }
}

export async function killProcessTree(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (
    !pid ||
    (process.platform === 'win32' && (child.exitCode !== null || child.signalCode !== null))
  ) {
    return;
  }

  const waitForExit = new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    child.once('exit', () => resolve());
    child.once('close', () => resolve());
  });

  async function waitForStop(ms: number) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        waitForExit.then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), ms);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      // Fallback below.
    }
    try {
      child.kill('SIGKILL');
    } catch {
      // Process already exited.
    }
    await waitForStop(1500);
    return;
  }

  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      child.kill('SIGTERM');
    } catch {
      return;
    }
  }

  // A detached shell can exit before its descendants release their sockets.
  async function groupStopped(group: number, ms: number) {
    const until = Date.now() + ms;
    await waitForStop(ms);
    while (true) {
      try {
        process.kill(-group, 0);
      } catch (error) {
        return error instanceof Error && 'code' in error && error.code === 'ESRCH';
      }
      if (Date.now() >= until) return false;
      await new Promise<void>((resolve) => setTimeout(resolve, 25));
    }
  }
  if (!(await groupStopped(pid, 1500))) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        // Process already exited.
      }
    }
    await groupStopped(pid, 1000);
  }
}

/**
 * Deletes a temporary folder. A server can leave files that are still in use for a moment and
 * folders without write access, such as the module cache of Go.
 */
function removeFolder(folder: string): void {
  const remove = () =>
    retryBusy(() =>
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }),
    );
  const allowChanges = (dir: string): void => {
    chmodSync(dir, 0o700);
    for (const entry of readdirSync(dir, { withFileTypes: true }))
      if (entry.isDirectory()) allowChanges(path.join(dir, entry.name));
  };
  try {
    remove();
  } catch {
    allowChanges(folder);
    remove();
  }
}

/** Waits for a server that starts at the same time, and tells whether it has ended as well. */
async function endsToo(peer: ManagedServer, ms = 1500): Promise<boolean> {
  const until = Date.now() + ms;
  while (!peer.getExitInfo().exited && Date.now() < until)
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
  return peer.getExitInfo().exited;
}

function assertServerRunning(
  managed: ManagedServer,
  sharesPackages: boolean,
  bothEnded = false,
): void {
  const exitInfo = managed.getExitInfo();
  if (exitInfo.exited) {
    const tail = managed.getStderrTail();
    const depMismatch = DEPENDENCY_ERROR_PATTERN.test(tail);
    const hint = tail.includes('EADDRINUSE')
      ? 'The server port is already in use. Make sure the server uses PORT or {port} and retry.'
      : bothEnded
        ? 'The command of --serve-cmd also ends in your project. Run it there to see the reason, then retry.'
        : managed.label === 'base' && (depMismatch || sharesPackages)
          ? 'The base worktree may have different dependencies. Pass --base-setup-cmd (for example "pnpm install --prefer-offline") and retry.'
          : 'Check --serve-cmd and ensure it binds to 127.0.0.1 using PORT or {port}.';
    const detail = tail ? ` Last output:\n${tail}` : '';
    throw new ServerStartError(
      `${managed.label} server exited before both servers were ready (code=${String(exitInfo.code)}, signal=${String(exitInfo.signal)}).${detail}`,
      hint,
    );
  }
}

async function waitForServerReady(
  managed: ManagedServer,
  readyPath: string,
  timeoutMs: number,
  sharesPackages: boolean,
  peer: ManagedServer,
): Promise<void> {
  const readyUrl = resolveRouteUrl(managed.url, readyPath);
  const deadline = Date.now() + timeoutMs;
  let lastStatus: number | undefined;

  while (Date.now() < deadline) {
    if (managed.getExitInfo().exited)
      assertServerRunning(managed, sharesPackages, await endsToo(peer));

    const remaining = Math.max(100, deadline - Date.now());
    try {
      const response = await fetch(readyUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.min(2000, remaining)),
      });
      if (response.status >= 200 && response.status < 500) {
        return;
      }
      lastStatus = response.status;
    } catch {
      // Server not listening yet.
    }

    await new Promise<void>((resolve) => setTimeout(resolve, 200));
  }

  const tail = managed.getStderrTail();
  const detail = tail ? ` Last output:\n${tail}` : '';
  const answer = lastStatus === undefined ? '' : ` The last answer was HTTP ${lastStatus}.`;
  const hint =
    managed.label === 'base' &&
    (DEPENDENCY_ERROR_PATTERN.test(tail) || (sharesPackages && lastStatus !== undefined))
      ? 'Dependency mismatch detected in the base worktree. Pass --base-setup-cmd (for example "pnpm install --prefer-offline") and retry.'
      : `Verify that --serve-cmd listens on PORT or {port} and responds at "${readyPath}" within ${timeoutMs}ms, or increase --ready-timeout.`;
  throw new ServerStartError(
    `Timed out after ${timeoutMs}ms waiting for ${managed.label} server at ${readyUrl}.${answer}${detail}`,
    hint,
  );
}

/** Lists paths of the repository in the given folders, as a Git command prints them with `-z`. */
function listPaths(args: string[], folders: string[], repoRoot: string): string[] {
  if (folders.length === 0) return [];
  const pathspecs = folders.map((folder) => folder || '.');
  return runGitCommand(['--literal-pathspecs', ...args, '-z', '--', ...pathspecs], repoRoot)
    .stdout.split('\0')
    .filter(Boolean);
}

/**
 * Gives the base worktree the packages that are installed in the project. Returns the folders with
 * packages and a warning for each kind of file that base takes from the project although it changed.
 */
function installFromProject(
  repoRoot: string,
  worktreeDir: string,
  servedDir: string,
  baseCommit: string,
): { linked: string[]; warnings: string[] } {
  const manifests = runGitCommand(['ls-files', '-z', '--', ':(glob)**/package.json'], worktreeDir)
    .stdout.split('\0')
    .map((file) => path.posix.dirname(file).replace(/^\.$/, ''));
  try {
    const folders = [...new Set(['', servedDir, ...manifests])];
    const packages = installPackages(repoRoot, worktreeDir, folders);
    const packageDirs = [...new Set([...packages.named, ...packages.absent, servedDir])];
    // Base must not serve the build of head, so the served package has to make its own.
    const shared = packages.shared.filter((dir) => dir !== servedDir);
    const listIgnored = ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory'];
    const ignored = listPaths(listIgnored, shared, repoRoot);
    const unbuilt = copyIgnoredFiles(repoRoot, worktreeDir, { shared, packageDirs }, ignored);

    const taken = [...unbuilt, ...packages.absent];
    const changed = new Set(
      [
        ...listPaths(['diff', '--name-only', baseCommit], taken, repoRoot),
        ...listPaths(['ls-files', '--others', '--exclude-standard'], taken, repoRoot),
      ].map((file) => ownerOf(file, packageDirs)),
    );
    const list = (dirs: string[]) =>
      dirs
        .filter((dir) => changed.has(dir))
        .map((dir) => dir || 'the root package')
        .join(', ');
    const warnings: string[] = [];
    if (list(unbuilt))
      warnings.push(
        `The base checkout has no build of ${list(unbuilt)}, so base uses the current one and changes in it can be missing here. Build it with --base-setup-cmd.`,
      );
    if (list(packages.absent))
      warnings.push(
        `The base checkout has no files of ${list(packages.absent)}, so base uses the current ones and changes in them can be missing here. Get them with --base-setup-cmd.`,
      );
    return { linked: packages.linked, warnings };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ServerStartError(
      `Failed to link node_modules into the temporary base worktree: ${detail}`,
      'Pass --base-setup-cmd (for example "pnpm install --prefer-offline") to install dependencies in the temporary worktree.',
      { cause: error },
    );
  }
}

/** Adds what is known about the base checkout to the warnings of every check. */
export function addCaptureWarnings(report: ReviewReport, warnings: string[] = []): ReviewReport {
  if (warnings.length > 0)
    for (const result of report.results)
      result.captureWarnings = [...warnings, ...(result.captureWarnings ?? [])];
  return report;
}

export async function withGitWorktreeServers<T>(
  options: GitWorktreeCompareOptions,
  callback: (servers: RunningWorktreeServers) => Promise<T>,
): Promise<T> {
  const baseRef = options.baseRef.trim();
  if (baseRef.length === 0 || baseRef.startsWith('-')) {
    throw new ServerStartError(
      `Invalid git ref "${options.baseRef}".`,
      'Provide a valid branch, tag, or commit ref such as "main" or "HEAD~1".',
    );
  }

  const serveCmd = options.serveCmd.trim();
  if (serveCmd.length === 0) {
    throw new ServerStartError(
      'Missing --serve-cmd for --base-ref comparison.',
      'Provide --serve-cmd (for example "pnpm dev --port {port}") so ui-review-kit can start both base and head servers.',
    );
  }

  const readyPath = normalizeRoute(options.readyPath ?? DEFAULT_READY_PATH);
  const readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;

  const topLevelResult = runGitCommand(['rev-parse', '--show-toplevel'], options.cwd);
  if (topLevelResult.status !== 0 || topLevelResult.stdout.length === 0) {
    throw new ServerStartError(
      `Directory "${options.cwd}" is not inside a git repository.${topLevelResult.stderr ? ` (${topLevelResult.stderr})` : ''}`,
      'Run --base-ref inside a git working tree or pass explicit --base and --head URLs.',
    );
  }

  const repoRoot = realpathSync(topLevelResult.stdout);
  const realCwd = realpathSync(options.cwd);
  // Git and Node can spell the same Windows temp directory with different short names.
  const prefix = runGitCommand(['rev-parse', '--show-prefix'], options.cwd);
  if (prefix.status !== 0) {
    throw new ServerStartError(
      'Git could not resolve the current package directory.',
      'Run git rev-parse --show-prefix from the package directory.',
    );
  }
  const relativeSubdir = prefix.stdout;

  const verifyRefResult = runGitCommand(
    ['rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`],
    repoRoot,
  );
  if (verifyRefResult.status !== 0 || verifyRefResult.stdout.length === 0) {
    throw new ServerStartError(
      `Git ref "${baseRef}" could not be resolved to a commit in "${repoRoot}".`,
      'Verify the branch, tag, or commit exists locally (for example "git fetch origin main" or use "HEAD~1").',
    );
  }
  const baseCommit = verifyRefResult.stdout;

  const tempParentDir = mkdtempSync(path.join(os.tmpdir(), 'ui-review-kit-worktree-'));
  const worktreeDir = path.join(tempParentDir, 'base');
  let worktreeAdded = false;
  let linkedFolders: string[] = [];
  let setupChild: ChildProcess | undefined;
  let baseServer: ManagedServer | undefined;
  let headServer: ManagedServer | undefined;
  let cleanupPromise: Promise<void> | undefined;
  let removed = false;

  // The result of the comparison counts, so a folder that stays behind is only a warning.
  const removeWorktree = (): void => {
    if (removed) return;
    removed = true;
    // Not "git worktree prune", which also drops a worktree on a drive that is not mounted now.
    const unregister = () =>
      runGitCommand(['worktree', 'remove', '-f', '-f', worktreeDir], repoRoot).status === 0;
    try {
      // The links go first, so that nothing below can follow one of them into the project.
      for (const folder of linkedFolders) removeFolder(folder);
      const unregistered = !worktreeAdded || unregister();
      removeFolder(worktreeDir);
      // Git refuses a folder that is damaged, but not one that is missing.
      if (!unregistered) unregister();
      removeFolder(tempParentDir);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const warn = options.warn ?? ((message: string) => console.error(message));
      warn(`Warning: The temporary folder "${tempParentDir}" could not be deleted: ${detail}`);
    }
  };

  const cleanup = (): Promise<void> => {
    if (cleanupPromise) {
      return cleanupPromise;
    }
    cleanupPromise = (async () => {
      await Promise.all([
        setupChild ? killProcessTree(setupChild) : Promise.resolve(),
        baseServer ? killProcessTree(baseServer.child) : Promise.resolve(),
        headServer ? killProcessTree(headServer.child) : Promise.resolve(),
      ]);

      removeWorktree();
    })();
    return cleanupPromise;
  };

  const onSignal = (signal: NodeJS.Signals): void => {
    void cleanup().finally(() => {
      process.exit(128 + os.constants.signals[signal]);
    });
  };
  // Playwright also listens for these signals and can end the process while the cleanup waits.
  const onExit = (): void => {
    if (removed) return;
    for (const child of [setupChild, baseServer?.child, headServer?.child])
      if (child) killProcessTreeNow(child);
    removeWorktree();
  };

  // npm and npx pass a Ctrl+C on that the terminal has already sent, so it arrives twice. Without a
  // listener, the second one would end the process during the cleanup, which takes a few seconds.
  for (const signal of STOP_SIGNALS) process.on(signal, onSignal);
  process.once('exit', onExit);

  try {
    // A checkout hook of the project can need packages that the new worktree does not have yet.
    worktreeAdded = true;
    const addResult = runGitCommand(
      ['-c', 'core.hooksPath=/dev/null', 'worktree', 'add', '--detach', worktreeDir, baseCommit],
      repoRoot,
    );
    if (addResult.status !== 0) {
      throw new ServerStartError(
        `Failed to create temporary git worktree for "${baseRef}": ${addResult.stderr || addResult.stdout}`,
        'Check git worktree status ("git worktree list") and ensure the repository is healthy.',
      );
    }

    const baseWorkDir = path.join(worktreeDir, relativeSubdir);

    if (!existsSync(baseWorkDir)) {
      throw new ServerStartError(
        `Working directory "${relativeSubdir}" does not exist in git ref "${baseRef}".`,
        'Run ui-review-kit from a directory that exists on both baseRef and the current working tree.',
      );
    }

    let warnings: string[] = [];
    if (options.baseSetupCmd !== undefined && options.baseSetupCmd.trim().length > 0) {
      const setupResult = await runShellCommand(
        options.baseSetupCmd,
        baseWorkDir,
        Math.max(readyTimeoutMs * 4, 120000),
        (child) => {
          setupChild = child;
        },
      );
      setupChild = undefined;
      if (setupResult.status !== 0) {
        const output = setupResult.stderr || setupResult.stdout;
        throw new ServerStartError(
          `Base setup command failed with exit code ${setupResult.status}.${output ? ` Output:\n${output}` : ''}`,
          'Fix --base-setup-cmd so dependencies or build artifacts prepare cleanly inside the temporary worktree.',
        );
      }
    } else {
      const servedDir = relativeSubdir.replace(/\/$/, '');
      const packages = installFromProject(repoRoot, worktreeDir, servedDir, baseCommit);
      linkedFolders = packages.linked;
      warnings = packages.warnings;
    }
    const linkedPackages = linkedFolders.length > 0;

    const [basePort, headPort] = await allocatePortPair();
    // From version 11, pnpm compares the installed packages with the manifest before it runs a
    // script. In base it would install the older ones through the links into the project.
    baseServer = startServerProcess('base', serveCmd, baseWorkDir, basePort, {
      ...(linkedPackages ? { pnpm_config_verify_deps_before_run: 'false' } : {}),
    });
    headServer = startServerProcess('head', serveCmd, realCwd, headPort);

    await Promise.all([
      waitForServerReady(baseServer, readyPath, readyTimeoutMs, linkedPackages, headServer),
      waitForServerReady(headServer, readyPath, readyTimeoutMs, false, baseServer),
    ]);

    // The first server may have exited while its peer was still starting.
    assertServerRunning(baseServer, linkedPackages);
    assertServerRunning(headServer, false);
    return await callback({
      baseUrl: baseServer.url,
      headUrl: headServer.url,
      baseRef,
      baseCommit,
      worktreeDir,
      warnings,
    });
  } finally {
    await cleanup();
    for (const signal of STOP_SIGNALS) process.removeListener(signal, onSignal);
    process.removeListener('exit', onExit);
  }
}

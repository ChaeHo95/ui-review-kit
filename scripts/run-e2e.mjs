import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Slowest first, so that a long script does not start last and extend the run.
export const E2E_SCRIPTS = [
  { file: 'scripts/e2e-scenario.mjs' },
  { file: 'scripts/e2e-smoke.mjs' },
  { file: 'scripts/e2e-audit.mjs' },
  { file: 'scripts/e2e-capture.mjs' },
  { file: 'scripts/e2e-viewer.mjs' },
  { file: 'scripts/e2e-policy.mjs' },
  { file: 'scripts/e2e-mcp-tools.mjs' },
  { file: 'scripts/action.test.mjs', nodeArgs: ['--test'] },
];

export function parseConcurrency(value, cores = availableParallelism()) {
  // Every script drives its own Chromium, so half of the cores leaves room for the browsers.
  if (value === undefined || value === '') return Math.max(2, Math.floor(cores / 2));
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count <= 0)
    throw new Error(`E2E_CONCURRENCY must be a positive integer, got "${value}".`);
  return count;
}

function runScript({ file, nodeArgs = [] }, cwd, running) {
  return new Promise((resolve) => {
    const started = Date.now();
    const tempDir = mkdtempSync(path.join(tmpdir(), 'urk-e2e-'));
    const output = [];
    const child = spawn(process.execPath, [...nodeArgs, file], {
      cwd,
      env: { ...process.env, TMPDIR: tempDir, TEMP: tempDir, TMP: tempDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    running.add(child);
    let settled = false;
    const finish = (code, signal) => {
      if (settled) return;
      settled = true;
      running.delete(child);
      rmSync(tempDir, { recursive: true, force: true, maxRetries: 3 });
      resolve({ file, code, signal, output: output.join(''), ms: Date.now() - started });
    };
    child.stdout.setEncoding('utf8').on('data', (chunk) => output.push(chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk) => output.push(chunk));
    child.once('error', (error) => {
      output.push(`${error.message}\n`);
      finish(null, null);
    });
    child.once('close', finish);
  });
}

/** Runs every script, prints the log of each failed one, and returns the exit code. */
export async function runE2e(
  scripts,
  { concurrency, cwd = process.cwd(), log = console.log, running = new Set() },
) {
  const queue = [...scripts];
  const failed = [];
  const worker = async () => {
    for (let script = queue.shift(); script; script = queue.shift()) {
      const result = await runScript(script, cwd, running);
      const ok = result.code === 0;
      const reason = result.signal ? `signal ${result.signal}` : `exit ${result.code}`;
      log(`${ok ? 'pass' : 'FAIL'} ${result.file} (${reason}, ${(result.ms / 1000).toFixed(1)}s)`);
      if (!ok) failed.push(result);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, scripts.length) }, worker));
  for (const { file, output } of failed) log(`\n--- Log of ${file} ---\n${output.trimEnd()}`);
  log(
    failed.length
      ? `\n${failed.length} of ${scripts.length} end-to-end scripts failed: ${failed.map(({ file }) => file).join(', ')}`
      : `\nAll ${scripts.length} end-to-end scripts passed.`,
  );
  return failed.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const running = new Set();
  for (const [signal, code] of [
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ])
    process.once(signal, () => {
      for (const child of running) child.kill(signal);
      process.exit(code);
    });
  try {
    const concurrency = parseConcurrency(process.env.E2E_CONCURRENCY);
    const cwd = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    process.exitCode = await runE2e(E2E_SCRIPTS, { concurrency, cwd, running });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

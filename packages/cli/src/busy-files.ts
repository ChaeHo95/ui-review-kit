import { rmSync } from 'node:fs';

/** A swap of files and its way back can each wait this long. Together they stay below LOCK_LIMIT_MS. */
const BUSY_LIMIT_MS = 2000;

const pause = new Int32Array(new SharedArrayBuffer(4));

export function busyDeadline(): number {
  return Date.now() + BUSY_LIMIT_MS;
}

/**
 * Repeats an operation until the deadline while another program has the file open. Windows lets
 * nobody move or delete it until then, and a virus scanner opens each new file for a moment.
 * The retries of `rmSync` do not wait on Windows in Node.js 23, 24.0 to 24.20 and 26.0.
 */
export function retryBusy(operation: () => void, deadline = busyDeadline()): void {
  for (;;) {
    try {
      operation();
      return;
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : '';
      const busy = process.platform === 'win32' && /^(EACCES|EBUSY|ENOTEMPTY|EPERM)$/.test(code);
      if (!busy || Date.now() >= deadline) throw error;
      Atomics.wait(pause, 0, 0, 20);
    }
  }
}

/** Deletes a temporary file or folder. */
export function discard(target: string): void {
  try {
    retryBusy(() => rmSync(target, { recursive: true, force: true }));
  } catch {
    // One that stays must not hide the result of the run or the reason of a failure.
  }
}

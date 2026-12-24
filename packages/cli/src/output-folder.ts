import { accessSync, constants, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { CliUsageError } from './parse-args.js';

/** Replacing the files of a run takes milliseconds, so an older lock is from a stopped run. */
const LOCK_LIMIT_MS = 5000;

/** Stops a run whose results could not be saved, before it captures a page. Creates nothing. */
export function assertOutputFolder(folder: string): void {
  let existing = folder;
  while (!existsSync(existing) && existing !== path.dirname(existing))
    existing = path.dirname(existing);
  if (!statSync(existing).isDirectory())
    throw new CliUsageError(
      `The output cannot be saved because "${existing}" is a file. Choose another output directory.`,
    );
  try {
    accessSync(existing, constants.W_OK | constants.X_OK);
  } catch {
    throw new CliUsageError(
      `The output cannot be saved because there is no write access to "${existing}". Choose another output directory.`,
    );
  }
}

export function assertOutputFile(file: string): void {
  assertOutputFolder(path.dirname(file));
  if (existsSync(file) && statSync(file).isDirectory())
    throw new CliUsageError(`The output cannot be saved because "${file}" is a directory.`);
}

/**
 * Lets one run at a time replace the files of a folder. Two runs that end at the same moment would
 * otherwise move the files of each other. Returns a function that ends the lock.
 */
export function lockFolder(folder: string, limitMs = LOCK_LIMIT_MS): () => void {
  const lock = path.join(folder, '.review-lock');
  const release = () => rmSync(lock, { recursive: true, force: true });
  const pause = new Int32Array(new SharedArrayBuffer(4));
  let waitedMs = 0;
  for (;;) {
    try {
      mkdirSync(lock);
      return release;
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : undefined;
      // Windows answers EPERM while another run deletes its lock.
      if (code !== 'EEXIST' && (code !== 'EPERM' || waitedMs >= limitMs)) throw error;
      if (waitedMs >= limitMs) release();
      else Atomics.wait(pause, 0, 0, 20);
      waitedMs += 20;
    }
  }
}

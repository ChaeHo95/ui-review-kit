import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import path from 'node:path';
import { CliUsageError } from './parse-args.js';

/** The files that a comparison writes next to `images/`. */
export const REPORT_FILES = ['report.json', 'report.html'] as const;

/** Replacing the files of a run takes milliseconds, so an older lock is from a stopped run. */
const LOCK_LIMIT_MS = 5000;

/** A run adds files to its folder all the time, so a folder this old is from a killed run. */
const LEFTOVER_LIMIT_MS = 60 * 60 * 1000;

function unusable(reason: string): CliUsageError {
  return new CliUsageError(
    `The output cannot be saved because ${reason}. Choose another output directory.`,
  );
}

function assertWritable(target: string, mode: number): void {
  try {
    accessSync(target, mode);
  } catch {
    throw unusable(`there is no write access to "${target}"`);
  }
}

/** Stops a run whose results could not be saved, before it captures a page. Creates nothing. */
export function assertOutputFolder(folder: string): void {
  let existing = folder;
  let missing: string | undefined;
  while (!existsSync(existing) && existing !== path.dirname(existing)) {
    missing = existing;
    existing = path.dirname(existing);
  }
  if (!statSync(existing).isDirectory()) throw unusable(`"${existing}" is a file`);
  assertWritable(existing, constants.W_OK | constants.X_OK);
  if (missing !== undefined && lstatSync(missing, { throwIfNoEntry: false }))
    throw unusable(`"${missing}" is a link to a folder that does not exist`);
}

/** Checks a folder that gets `images/` and these files. Every run replaces the files. */
export function assertOutputs(folder: string, files: readonly string[]): void {
  assertOutputFolder(folder);
  assertOutputFolder(path.join(folder, 'images'));
  for (const name of files) {
    const file = path.join(folder, name);
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (info && !info.isFile()) throw unusable(`"${file}" is a directory or a link`);
  }
}

/** Checks a single file that is written in place. It can be a device such as `/dev/stdout`. */
export function assertOutputFile(file: string): void {
  if (!existsSync(file)) {
    assertOutputFolder(path.dirname(file));
    return;
  }
  if (statSync(file).isDirectory()) throw unusable(`"${file}" is a directory`);
  assertWritable(file, constants.W_OK);
}

/**
 * Lets one run at a time replace the files of a folder. Two runs that end at the same moment would
 * otherwise move the files of each other. Returns a function that ends the lock.
 */
export function lockFolder(folder: string, limitMs = LOCK_LIMIT_MS): () => void {
  const lock = path.join(folder, '.review-lock');
  const release = () => rmSync(lock, { recursive: true, force: true });
  const pause = new Int32Array(new SharedArrayBuffer(4));
  let lockedAt: number | undefined;
  let waitedMs = 0;
  for (;;) {
    try {
      mkdirSync(lock);
      return release;
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : undefined;
      // Windows answers EPERM while another run deletes its lock.
      if (code !== 'EEXIST' && (code !== 'EPERM' || waitedMs >= limitMs)) throw error;
      const since = lstatSync(lock, { throwIfNoEntry: false })?.mtimeMs;
      // Each run makes a lock of its own, so the limit counts for one lock at a time.
      if (since !== lockedAt) waitedMs = 0;
      lockedAt = since;
      // The clock of a network drive can differ, so the time of waiting counts as well.
      if (waitedMs >= limitMs || (since !== undefined && Date.now() - since > limitMs)) release();
      else Atomics.wait(pause, 0, 0, 20);
      waitedMs += 20;
    }
  }
}

/**
 * Deletes the temporary folders of runs that were killed while they wrote. A folder with a file
 * that is not new stays, because it can hold the only copy of an earlier result.
 */
export function removeLeftovers(imagesDir: string): void {
  for (const name of readdirSync(imagesDir)) {
    if (!/^\.review-\w{6}$/.test(name)) continue;
    const folder = path.join(imagesDir, name);
    try {
      const idleMs = Date.now() - lstatSync(folder).mtimeMs;
      if (idleMs > LEFTOVER_LIMIT_MS && readdirSync(folder).every((file) => /^new-/.test(file)))
        rmSync(folder, { recursive: true, force: true });
    } catch {
      // Another run can delete it at the same moment, and a leftover never stops a run.
    }
  }
}

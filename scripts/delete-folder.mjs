import { rm } from 'node:fs/promises';

/**
 * Deletes a folder in which a test ran programs. On Windows it stays locked until the last helper
 * process of a browser has ended, and `rmSync` fails at once then, even with `maxRetries`.
 */
export function deleteFolder(folder) {
  return rm(folder, { recursive: true, force: true, maxRetries: 10 });
}

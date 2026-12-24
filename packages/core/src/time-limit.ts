import type { BrowserContext } from 'playwright';

/** Has the name that Playwright gives to its own errors of this kind. */
function timeoutError(limitMs: number): Error {
  return Object.assign(new Error(`No answer within ${limitMs} ms.`), { name: 'TimeoutError' });
}

/**
 * Rejects when `work` takes longer than `limitMs`. A script can hold its page for good, and then no
 * call into that page ever ends.
 */
export async function endWithin<T>(
  work: Promise<T>,
  limitMs: number,
  createError: () => Error = () => timeoutError(limitMs),
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(createError()), limitMs);
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** Returns undefined when `work` fails or takes longer than `limitMs`. */
export async function answerWithin<T>(work: Promise<T>, limitMs: number): Promise<T | undefined> {
  return endWithin(work, limitMs).catch(() => undefined);
}

/** Closing takes milliseconds. A page that never closes must not hold the run. */
export async function closeContext(context: BrowserContext): Promise<void> {
  await answerWithin(context.close(), 5000);
}

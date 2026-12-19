export const DEFAULT_CONCURRENCY = 2;

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new Error(`Invalid concurrency "${String(concurrency)}". Provide a positive integer.`);
  }

  const results = new Array<R>(items.length);
  if (items.length === 0) {
    return results;
  }

  let nextIndex = 0;
  let firstError: unknown;
  let hasError = false;

  const workerCount = Math.min(concurrency, items.length);
  const runners = Array.from({ length: workerCount }, async () => {
    while (!hasError) {
      const currentIndex = nextIndex;
      if (currentIndex >= items.length) {
        return;
      }
      nextIndex += 1;

      const item = items[currentIndex];
      if (item === undefined) {
        return;
      }

      try {
        results[currentIndex] = await worker(item, currentIndex);
      } catch (error) {
        if (!hasError) {
          hasError = true;
          firstError = error;
        }
        return;
      }
    }
  });

  await Promise.all(runners);

  if (hasError) {
    throw firstError;
  }

  return results;
}

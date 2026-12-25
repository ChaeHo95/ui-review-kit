import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Comparing a very large image takes more than the default of five seconds on a busy computer.
    testTimeout: 60_000,
  },
});

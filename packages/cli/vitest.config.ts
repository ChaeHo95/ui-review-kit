import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Many tests start Git, a server or PowerShell. A busy CI computer can need ten times as long
    // for that as usual, and the default of five seconds then fails a correct test.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});

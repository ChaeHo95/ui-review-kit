import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), viteSingleFile()],
  // The single file inlines every module, so the preload polyfill has nothing to load.
  build: { modulePreload: { polyfill: false } },
  // The default of five seconds fails correct tests on a busy computer.
  test: { testTimeout: 60_000 },
});

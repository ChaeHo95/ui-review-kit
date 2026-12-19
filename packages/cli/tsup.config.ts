import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node20',
  clean: true,
  noExternal: ['@ui-review-kit/core'],
  banner: {
    js: '#!/usr/bin/env node',
  },
});

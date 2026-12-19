import { chmodSync, copyFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsup';

const cliDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(cliDir, '../..');
const viewerTemplateSource = path.resolve(cliDir, '../viewer/dist/index.html');
const viewerTemplateDest = path.resolve(cliDir, 'dist/viewer-template.html');
const cliEntryDest = path.resolve(cliDir, 'dist/index.js');
const rootReadmeSource = path.resolve(repoRoot, 'README.md');
const rootLicenseSource = path.resolve(repoRoot, 'LICENSE');
const cliReadmeDest = path.resolve(cliDir, 'README.md');
const cliLicenseDest = path.resolve(cliDir, 'LICENSE');

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node20',
  clean: true,
  noExternal: ['@ui-review-kit/core'],
  external: ['playwright', 'pixelmatch', 'pngjs'],
  banner: {
    js: '#!/usr/bin/env node',
  },
  onSuccess: async () => {
    if (!existsSync(viewerTemplateSource)) {
      throw new Error(
        `Missing built viewer template at ${viewerTemplateSource}. Build @ui-review-kit/viewer before ui-review-kit.`,
      );
    }
    copyFileSync(viewerTemplateSource, viewerTemplateDest);
    if (existsSync(rootReadmeSource)) {
      copyFileSync(rootReadmeSource, cliReadmeDest);
    }
    if (existsSync(rootLicenseSource)) {
      copyFileSync(rootLicenseSource, cliLicenseDest);
    }
    if (existsSync(cliEntryDest)) {
      chmodSync(cliEntryDest, 0o755);
    }
  },
});

import {
  chmodSync,
  mkdirSync,
  copyFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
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

const RAW_ASSETS_BASE_URL =
  'https://raw.githubusercontent.com/chaeho95/ui-review-kit/main/docs/assets/';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  target: 'node20',
  clean: true,
  noExternal: ['@ui-review-kit/core'],
  external: [
    '@axe-core/playwright',
    'playwright',
    'pixelmatch',
    'pngjs',
    'zod',
    '@modelcontextprotocol/sdk',
  ],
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
    const skillDir = path.join(cliDir, 'dist/skills/ui-review-kit');
    const scriptsDir = path.join(skillDir, 'scripts');
    mkdirSync(scriptsDir, { recursive: true });
    copyFileSync(
      path.join(repoRoot, 'scripts/design-evidence.mjs'),
      path.join(scriptsDir, 'design-evidence.mjs'),
    );
    copyFileSync(path.join(repoRoot, 'SKILL.md'), path.join(skillDir, 'SKILL.md'));
    if (existsSync(rootReadmeSource)) {
      const readmeContent = readFileSync(rootReadmeSource, 'utf8');
      const npmReadme = readmeContent.replaceAll('docs/assets/', RAW_ASSETS_BASE_URL);
      writeFileSync(cliReadmeDest, npmReadme, 'utf8');
    }
    if (existsSync(rootLicenseSource)) {
      copyFileSync(rootLicenseSource, cliLicenseDest);
    }
    if (existsSync(cliEntryDest)) {
      chmodSync(cliEntryDest, 0o755);
    }
  },
});

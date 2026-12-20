import { execFileSync } from 'node:child_process';
import { statSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkAgentReview } from './verify-agent-review.mjs';

export function checkFiles(hasFile) {
  for (const file of [
    'package.json',
    'README.md',
    'LICENSE',
    'dist/index.js',
    'dist/skills/ui-review-kit/SKILL.md',
    'dist/skills/ui-review-kit/scripts/design-evidence.mjs',
    'dist/viewer-template.html',
    'ui-review-kit.schema.json',
  ]) {
    if (!hasFile(file)) throw new Error('Missing package file: ' + file);
  }
}

export function checkCli(version, run) {
  const output = run('--version').trim();
  if (!output.startsWith(`ui-review-kit v${version} (schema `)) {
    throw new Error(`Expected ui-review-kit v${version}, got "${output}".`);
  }
  if (!run('--help').includes('Usage: ui-review-kit')) {
    throw new Error('Missing CLI usage text.');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const version = process.argv[2];
  if (!version || !/^\d+\.\d+\.\d+$/.test(version))
    throw new Error('Expected a version such as 0.3.1.');
  const cwd = mkdtempSync(path.join(tmpdir(), 'urk-published-'));
  try {
    writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ private: true }));
    execFileSync('pnpm', ['add', '--save-exact', '--ignore-scripts', `ui-review-kit@${version}`], {
      cwd,
      stdio: 'inherit',
    });
    checkFiles((file) =>
      statSync(path.join(cwd, 'node_modules', 'ui-review-kit', file), {
        throwIfNoEntry: false,
      })?.isFile(),
    );
    for (const name of ['ui-review-kit', 'urk']) {
      const cli = path.join(cwd, 'node_modules', '.bin', name);
      checkCli(version, (flag) => execFileSync(cli, [flag], { cwd, encoding: 'utf8' }));
    }
    if (process.argv.includes('--browser')) await checkAgentReview(cwd);
    console.log(`Verified ui-review-kit@${version} from the registry.`);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

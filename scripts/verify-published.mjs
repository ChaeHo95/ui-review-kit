import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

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
    const cli = path.join(cwd, 'node_modules', '.bin', 'ui-review-kit');
    checkCli(version, (flag) => execFileSync(cli, [flag], { cwd, encoding: 'utf8' }));
    console.log(`Verified ui-review-kit@${version} from the registry.`);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

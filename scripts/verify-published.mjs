import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkAgentReview } from './verify-agent-review.mjs';

export function checkReadme(source, published) {
  const expected = source.replaceAll(
    'docs/assets/',
    'https://raw.githubusercontent.com/chaeho95/ui-review-kit/main/docs/assets/',
  );
  if (expected !== published) throw new Error('Installed README differs from the release source.');
}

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
    const [major, minor, patch] = version.split('.').map(Number);
    const workflows = major > 0 || minor >= 6;
    const browser = process.argv.includes('--browser');
    const parser = major > 0 || minor > 7 || (minor === 7 && patch >= 19);
    execFileSync(
      'pnpm',
      [
        'add',
        '--save-exact',
        '--ignore-scripts',
        `ui-review-kit@${version}`,
        ...(browser && workflows ? ['typescript@5.9.3'] : []),
        ...(browser && parser ? ['typescript-7@npm:typescript@7.1.2'] : []),
      ],
      {
        cwd,
        stdio: 'inherit',
      },
    );
    checkFiles((file) =>
      statSync(path.join(cwd, 'node_modules', 'ui-review-kit', file), {
        throwIfNoEntry: false,
      })?.isFile(),
    );
    for (const name of ['ui-review-kit', 'urk']) {
      const cli = path.join(cwd, 'node_modules', '.bin', name);
      checkCli(version, (flag) => execFileSync(cli, [flag], { cwd, encoding: 'utf8' }));
    }
    const installed = path.join(cwd, 'node_modules/ui-review-kit');
    const sourceVersion = JSON.parse(
      readFileSync(new URL('../packages/cli/package.json', import.meta.url), 'utf8'),
    ).version;
    if (sourceVersion === version)
      checkReadme(
        readFileSync(new URL('../README.md', import.meta.url), 'utf8'),
        readFileSync(path.join(installed, 'README.md'), 'utf8'),
      );
    if (browser) {
      // Versions after 0.7.19 list only the tokens that an edit can affect.
      await checkAgentReview(cwd, {
        tokens: major > 0 || minor > 7 || (minor === 7 && patch >= 20),
        savedState: major > 0 || minor > 12 || (minor === 12 && patch >= 3),
      });
      if (workflows)
        for (const fixture of [
          'e2e-policy.mjs',
          'e2e-scenario.mjs',
          ...(major > 0 || minor >= 7 ? ['e2e-audit.mjs'] : []),
          ...(major > 0 || minor >= 11 ? ['e2e-mcp-tools.mjs'] : []),
        ]) {
          execFileSync(
            process.execPath,
            [
              fileURLToPath(new URL(fixture, import.meta.url)),
              installed,
              ...((fixture === 'e2e-audit.mjs' || fixture === 'e2e-policy.mjs') &&
              (major > 0 || minor > 7 || (minor === 7 && patch >= 1))
                ? ['patch']
                : []),
              ...(fixture === 'e2e-scenario.mjs' &&
              (major > 0 || minor > 7 || (minor === 7 && patch >= 16))
                ? ['role-expiry']
                : []),
              ...(fixture === 'e2e-scenario.mjs' &&
              (major > 0 || minor > 7 || (minor === 7 && patch >= 15))
                ? ['role-route']
                : []),
              ...(fixture === 'e2e-scenario.mjs' &&
              (major > 0 || minor > 7 || (minor === 7 && patch >= 14))
                ? ['final-marker']
                : []),
              ...(fixture === 'e2e-policy.mjs' &&
              (major > 0 || minor > 7 || (minor === 7 && patch >= 15))
                ? ['namespace-alias']
                : []),
              ...(fixture === 'e2e-policy.mjs' &&
              (major > 0 || minor > 7 || (minor === 7 && patch >= 14))
                ? ['token-name']
                : []),
              ...(fixture === 'e2e-audit.mjs' &&
              (major > 0 || minor > 7 || (minor === 7 && patch >= 14))
                ? ['rendered-copy']
                : []),
              ...(fixture === 'e2e-audit.mjs' &&
              (major > 0 || minor > 7 || (minor === 7 && patch >= 2))
                ? ['exclusive']
                : []),
              ...((fixture === 'e2e-policy.mjs' || fixture === 'e2e-audit.mjs') &&
              (major > 0 || minor > 7 || (minor === 7 && patch >= 3))
                ? ['ready']
                : []),
              ...(fixture === 'e2e-scenario.mjs' && (major > 0 || minor >= 7)
                ? ['diagnostics']
                : []),
              ...(fixture === 'e2e-scenario.mjs' &&
              (major > 0 || minor > 7 || (minor === 7 && patch >= 7))
                ? ['coverage']
                : []),
              ...(fixture === 'e2e-audit.mjs' &&
              (major > 0 || minor > 7 || (minor === 7 && patch >= 12))
                ? ['hash-route']
                : []),
              ...(fixture === 'e2e-policy.mjs' &&
              (major > 0 || minor > 7 || (minor === 7 && patch >= 12))
                ? ['policy-context']
                : []),
              ...(fixture === 'e2e-policy.mjs' &&
              (major > 0 || minor > 7 || (minor === 7 && patch >= 8))
                ? ['theme']
                : []),
              ...(fixture === 'e2e-policy.mjs' && parser ? ['parser'] : []),
              ...((fixture === 'e2e-audit.mjs' || fixture === 'e2e-scenario.mjs') &&
              (major > 0 || minor >= 9)
                ? ['color-scheme']
                : []),
              ...(fixture === 'e2e-scenario.mjs' &&
              (major > 0 || minor > 9 || (minor === 9 && patch >= 1))
                ? ['overlay-steps']
                : []),
              ...((fixture === 'e2e-audit.mjs' || fixture === 'e2e-scenario.mjs') &&
              (major > 0 || minor > 10 || (minor === 10 && patch >= 1))
                ? ['state-file']
                : []),
              ...(fixture === 'e2e-audit.mjs' &&
              (major > 0 || minor > 10 || (minor === 10 && patch >= 1))
                ? ['expired-cookie']
                : []),
              ...(fixture === 'e2e-audit.mjs' &&
              (major > 0 || minor > 12 || (minor === 12 && patch >= 3))
                ? ['other-address']
                : []),
              ...(fixture === 'e2e-audit.mjs' && (major > 0 || minor >= 11) ? ['header'] : []),
              ...((fixture === 'e2e-audit.mjs' || fixture === 'e2e-scenario.mjs') &&
              (major > 0 || minor > 12 || (minor === 12 && patch >= 2))
                ? ['failed-save']
                : []),
              ...(fixture === 'e2e-scenario.mjs' && (major > 0 || minor >= 11)
                ? ['routes', 'expected-status', 'plan-errors', 'header-env']
                : []),
            ],
            { cwd, stdio: 'inherit', timeout: 300000 },
          );
        }
    }
    console.log(`Verified ui-review-kit@${version} from the registry.`);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

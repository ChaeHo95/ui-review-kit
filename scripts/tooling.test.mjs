import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ESLint } from 'eslint';
import * as prettier from 'prettier';

const require = createRequire(import.meta.url);
const read = (file) => readFileSync(file, 'utf8');
const lines = (file) =>
  read(file)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
const GENERATED = [
  'node_modules/',
  'dist/',
  'build/',
  'coverage/',
  '.pnpm-store/',
  '.ui-review-kit/',
  '.demo-pages/',
  '.local/',
  'playwright-report/',
  'test-results/',
];

test('Prettier keeps the documented style and formats with it', async () => {
  const config = JSON.parse(read('.prettierrc.json'));
  assert.deepEqual(config, {
    semi: true,
    singleQuote: true,
    trailingComma: 'all',
    tabWidth: 2,
    printWidth: 100,
    endOfLine: 'lf',
  });
  assert.deepEqual(await prettier.resolveConfig('packages/cli/src/index.ts'), config);
  assert.equal(
    await prettier.format('const a = {b:"c"}\r\n', { ...config, parser: 'babel' }),
    "const a = { b: 'c' };\n",
  );
});

test('Prettier skips generated output and still covers workflows, JSON and Markdown', async () => {
  const ignorePath = ['.gitignore', '.prettierignore'];
  for (const dir of GENERATED) {
    assert.ok(lines('.gitignore').includes(dir), '.gitignore lacks ' + dir);
    assert.ok(lines('.prettierignore').includes(dir), '.prettierignore lacks ' + dir);
  }
  for (const file of ['.demo-pages/index.html', 'packages/cli/dist/index.js', 'pnpm-lock.yaml']) {
    assert.equal((await prettier.getFileInfo(file, { ignorePath })).ignored, true, file);
  }
  for (const [file, parser] of [
    ['.github/workflows/ci.yml', 'yaml'],
    ['action.yml', 'yaml'],
    ['packages/cli/ui-review-kit.schema.json', 'json'],
    ['docs/cli.md', 'markdown'],
    ['packages/viewer/src/styles.css', 'css'],
    ['packages/viewer/src/App.tsx', 'typescript'],
    ['scripts/prepare.mjs', 'babel'],
  ]) {
    const info = await prettier.getFileInfo(file, { ignorePath });
    assert.deepEqual(info, { ignored: false, inferredParser: parser }, file);
  }
  const scripts = JSON.parse(read('package.json')).scripts;
  for (const name of ['format', 'format:check']) {
    assert.match(scripts[name], /--ignore-path \.gitignore --ignore-path \.prettierignore \.$/);
  }
});

const eslint = new ESLint();
async function rules(filePath, code) {
  const [result] = await eslint.lintText(code, { filePath });
  assert.equal(result.fatalErrorCount, 0, JSON.stringify(result.messages));
  return result.messages.map((message) => message.ruleId).sort();
}

test('ESLint enforces the shared rules in scripts and TypeScript', async () => {
  assert.deepEqual(
    await rules('scripts/sample.mjs', 'var a = 1;\nlet b = 2;\nif (a == b) process.exit();\n'),
    ['eqeqeq', 'no-var', 'prefer-const'],
  );
  assert.deepEqual(await rules('scripts/sample.mjs', 'document.title = "x";\n'), ['no-undef']);
  assert.deepEqual(
    await rules(
      'packages/cli/src/sample.ts',
      "import { Foo } from './foo.js';\nconst unused = 1;\nconst _kept = 2;\nexport const value: any = null as unknown as Foo;\n",
    ),
    [
      '@typescript-eslint/consistent-type-imports',
      '@typescript-eslint/no-explicit-any',
      '@typescript-eslint/no-unused-vars',
    ],
  );
  assert.deepEqual(
    await rules('packages/cli/src/sample.ts', 'export function f(_skipped: number): void {}\n'),
    [],
  );
});

test('ESLint leaves formatting to Prettier and rejects stale disable comments', async () => {
  // Wrong quotes, no semicolon and odd spacing are Prettier's business.
  assert.deepEqual(await rules('scripts/sample.mjs', 'export const a = [ "x" ,1 ]\n'), []);
  const [result] = await eslint.lintText(
    '// eslint-disable-next-line no-var\nexport const a = 1;\n',
    {
      filePath: 'scripts/sample.mjs',
    },
  );
  assert.equal(result.errorCount, 1);
  assert.match(result.messages[0].message, /Unused eslint-disable directive/);
});

test('ESLint checks the rules of hooks in the viewer only', async () => {
  const code =
    "import { useEffect, useState } from 'react';\n" +
    'export function Sample({ on }: { on: boolean }) {\n' +
    '  if (on) useState(0);\n' +
    '  const [count] = useState(1);\n' +
    '  useEffect(() => {\n    console.log(count);\n  }, []);\n' +
    '  return null;\n}\n';
  assert.deepEqual(await rules('packages/viewer/src/Sample.tsx', code), [
    'react-hooks/exhaustive-deps',
    'react-hooks/rules-of-hooks',
  ]);
  assert.deepEqual(await rules('packages/cli/src/sample.ts', code), []);
});

test('ESLint ignores generated output and nothing else', async () => {
  for (const file of [
    '.demo-pages/app.js',
    'packages/cli/dist/index.js',
    'packages/viewer/dist/assets/app.js',
    'coverage/lcov-report/sorter.js',
    'node_modules/pkg/index.js',
  ]) {
    assert.equal(await eslint.isPathIgnored(file), true, file);
  }
  for (const file of [
    'eslint.config.mjs',
    'commitlint.config.mjs',
    'scripts/prepare.mjs',
    'packages/core/src/index.ts',
    'packages/viewer/src/App.tsx',
    'examples/demo-app/vite.config.ts',
  ]) {
    assert.equal(await eslint.isPathIgnored(file), false, file);
  }
  assert.equal(JSON.parse(read('package.json')).scripts.lint, 'eslint . --max-warnings=0');
});

test('CI runs the CLI on the oldest Node.js version that the package supports', () => {
  const major = (range) => Number(/\d+/.exec(range)[0]);
  const oldest = major(JSON.parse(read('packages/cli/package.json')).engines.node);
  const matrix = /^ {8}node: \[([\d, ]+)\]$/m.exec(read('.github/workflows/ci.yml'));
  assert.ok(matrix, 'The CI workflow names no Node.js versions');
  const tested = matrix[1].split(',').map(Number);
  assert.equal(tested[0], oldest);
  // The job of the repository itself covers the version in .nvmrc.
  assert.ok(!tested.includes(major(read('.nvmrc'))));
  for (const name of ['core', 'cli']) {
    const { devDependencies } = JSON.parse(read(`packages/${name}/package.json`));
    assert.equal(major(devDependencies['@types/node']), oldest, name);
  }
  assert.match(read('packages/cli/src/doctor.ts'), new RegExp(`MIN_NODE_MAJOR = ${oldest};`));
});

test('lint-staged lints and formats code and formats the other text files', () => {
  assert.deepEqual(JSON.parse(read('package.json'))['lint-staged'], {
    '*.{js,mjs,cjs,ts,tsx}': ['eslint --max-warnings=0', 'prettier --write'],
    '*.{json,md,yml,yaml,css,html}': ['prettier --write'],
  });
});

test('Husky hooks run lint-staged, commitlint and the workspace check', () => {
  for (const [hook, command] of [
    ['pre-commit', 'pnpm exec lint-staged'],
    ['commit-msg', 'pnpm exec commitlint --edit "$1"'],
    ['pre-push', 'pnpm run check'],
  ]) {
    const file = path.join('.husky', hook);
    assert.equal(lines(file).at(-1), command, file);
    if (process.platform !== 'win32') {
      assert.ok(statSync(file).mode & 0o111, file + ' must be executable');
    }
  }
  assert.equal(JSON.parse(read('package.json')).scripts.prepare, 'node scripts/prepare.mjs');
});

test(
  'the pre-push hook does not hand its repository to the tests',
  { skip: process.platform === 'win32' },
  (t) => {
    const root = mkdtempSync(path.join(tmpdir(), 'urk-hook-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(path.join(root, 'pnpm'), '#!/bin/sh\necho "$@"\nenv\n', { mode: 0o755 });
    const gitDir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { encoding: 'utf8' });
    const result = spawnSync('sh', ['.husky/pre-push'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: root + path.delimiter + process.env.PATH,
        GIT_DIR: gitDir.trim(),
        GIT_INDEX_FILE: 'index',
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^run check\n/);
    assert.doesNotMatch(result.stdout, /^GIT_(DIR|INDEX_FILE)=/m);
  },
);

test('the prepare script skips hook setup in CI, with HUSKY=0 and in production', () => {
  const hooksPath = () =>
    spawnSync('git', ['config', '--get', 'core.hooksPath'], { encoding: 'utf8' }).stdout;
  const before = hooksPath();
  for (const env of [{ CI: 'true' }, { HUSKY: '0' }, { NODE_ENV: 'production' }]) {
    const clean = { ...process.env, CI: '', HUSKY: '', NODE_ENV: '', ...env };
    const result = spawnSync(process.execPath, ['scripts/prepare.mjs'], {
      env: clean,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout + result.stderr, '');
  }
  assert.equal(hooksPath(), before);
});

test(
  'Git runs the hooks from .husky in a local checkout',
  { skip: process.env.CI === 'true' || process.env.HUSKY === '0' || !existsSync('.git') },
  () => {
    const hooksPath = execFileSync('git', ['config', '--get', 'core.hooksPath'], {
      encoding: 'utf8',
    }).trim();
    assert.equal(hooksPath, '.husky/_', 'Run "node scripts/prepare.mjs" to restore the hooks.');
    for (const hook of ['pre-commit', 'commit-msg', 'pre-push']) {
      assert.ok(existsSync(path.join('.husky/_', hook)), hook);
    }
  },
);

const commitlintBin = path.join(
  path.dirname(require.resolve('@commitlint/cli/package.json')),
  'cli.js',
);
function commitlint(message) {
  const result = spawnSync(process.execPath, [commitlintBin], { input: message, encoding: 'utf8' });
  return { status: result.status, output: result.stdout + result.stderr };
}

test('commitlint accepts the project format, squash suffixes and breaking markers', () => {
  for (const message of [
    'feat(cli): add a flag\n\n- Add the flag\n',
    'fix(repo): keep the hook path (#12)\n\n- Keep the path\n- Verification: pnpm run check\n',
    'feat(cli)!: drop a flag\n\n- Drop the flag\n',
    'chore(ci/release): pin an action\n\n- Pin the action\n# a comment line\n',
  ]) {
    const result = commitlint(message);
    assert.equal(result.status, 0, message + result.output);
  }
});

test('commitlint rejects each kind of invalid message with its rule', () => {
  for (const [message, rule] of [
    ['feat: add a flag\n\n- Add the flag\n', 'scope-empty'],
    ['wip(cli): add a flag\n\n- Add the flag\n', 'type-enum'],
    ['feat(cli): add a flag.\n\n- Add the flag\n', 'subject-full-stop'],
    ['feat(cli): ' + 'a'.repeat(95) + '\n\n- Add the flag\n', 'header-max-length'],
    ['feat(cli): add a flag\n', 'project-message'],
    ['feat(cli): add a flag\n\nPlain paragraph\n', 'project-message'],
    ['feat(cli): add a flag\n\n- Add the flag\n\nRefs: 12\n', 'project-message'],
    ['feat(cli): \ud50c\ub798\uadf8 \ucd94\uac00\n\n- Add the flag\n', 'project-message'],
    ['feat(cli): add a flag\n\n- Add \u2014 the flag\n', 'writing-style'],
    ['feat(cli): add a flag\n\n- Add the\u00a0flag\n', 'writing-style'],
    [
      'feat(cli): add a flag\n\n- Add the flag\n- Co-Authored-By: Claude <noreply@anthropic.com>\n',
      'no-ai-attribution',
    ],
    ["Merge branch 'main' into feature\n", 'project-message'],
    ['fixup! feat(cli): add a flag\n', 'project-message'],
  ]) {
    const result = commitlint(message);
    assert.equal(result.status, 1, message);
    assert.ok(result.output.includes('[' + rule + ']'), message + result.output);
  }
});

test('the packages are checked with the types of the oldest supported Node.js', () => {
  const { engines, devDependencies } = JSON.parse(read('packages/cli/package.json'));
  const oldest = engines.node.match(/^>=(\d+)$/)[1];
  const core = JSON.parse(read('packages/core/package.json')).devDependencies;
  for (const dependencies of [devDependencies, core])
    assert.match(dependencies['@types/node'], new RegExp(`^\\^${oldest}\\.`));
});

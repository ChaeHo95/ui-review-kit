import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const action = readFileSync(new URL('../action.yml', import.meta.url), 'utf8');

test(
  'exit code 2 leaves previous files intact and returns no stale outputs',
  { skip: process.platform === 'win32' },
  (t) => {
    const out = mkdtempSync(path.join(tmpdir(), 'action output '));
    t.after(() => rmSync(out, { recursive: true, force: true }));
    const env = Object.fromEntries(
      Array.from(action.matchAll(/^ {8}([A-Z_]+): /gm), (match) => [match[1], '']),
    );
    const output = path.join(out, 'outputs');
    writeFileSync(path.join(out, 'report.json'), '{"summary":{"status":"pass"}}');
    writeFileSync(path.join(out, 'summary.md'), 'previous');
    writeFileSync(path.join(out, 'report.html'), 'previous');
    const script = action.split('id: run-review')[1].split('run: |')[1].split('    - name:')[0];
    const result = spawnSync('bash', ['-c', script], {
      env: {
        ...process.env,
        ...env,
        CLI_PATH: 'packages/cli/dist/index.js',
        TIMEOUT_MS: '0',
        OUT_DIR: out,
        GITHUB_OUTPUT: output,
      },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(output, 'utf8').trim().split('\n'), [
      'status=error',
      'exit-code=2',
      'report-html=',
      'report-json=',
      'summary-markdown=',
      'has-artifacts=false',
    ]);
    assert.equal(readFileSync(path.join(out, 'summary.md'), 'utf8'), 'previous');
  },
);

const bash = { skip: process.platform === 'win32' };

/** Runs the script of one step with every input empty, except for those that are given. */
function runStep(name, env, cwd) {
  const script = action.split(name)[1].split('run: |')[1].split('    - name:')[0];
  const inputs = Array.from(action.matchAll(/^ {8}([A-Z_]+): /gm), (match) => [match[1], '']);
  return spawnSync('bash', ['-c', script], {
    cwd,
    env: { ...process.env, ...Object.fromEntries(inputs), ...env },
    encoding: 'utf8',
  });
}

/** Puts a command in front of the PATH that lists its arguments, one line per call. */
function fakeCommand(dir, name, exitCode) {
  const file = path.join(dir, name);
  writeFileSync(file, `#!/bin/sh\necho "$*" >> "$CALLS"\nexit ${exitCode}\n`, { mode: 0o755 });
  return { CALLS: path.join(dir, 'calls'), PATH: dir + path.delimiter + process.env.PATH };
}

test('reports an error when the CLI cannot start and ignores an older report', bash, (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'action start '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const file of ['report.json', 'report.html', 'summary.md'])
    writeFileSync(path.join(dir, file), '{"summary":{"status":"fail"}}');
  const output = path.join(dir, 'outputs');
  // npx ends with 1 when the registry does not answer, and node when the file is missing.
  for (const env of [
    { ...fakeCommand(dir, 'npx', 1), URK_VERSION: '99.0.0' },
    { CLI_PATH: path.join(dir, 'missing.js') },
  ]) {
    rmSync(output, { force: true });
    const result = runStep('id: run-review', { ...env, OUT_DIR: dir, GITHUB_OUTPUT: output }, dir);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(output, 'utf8').trim().split('\n'), [
      'status=error',
      'exit-code=2',
      'report-html=',
      'report-json=',
      'summary-markdown=',
      'has-artifacts=false',
    ]);
  }
});

test('leaves the policy and the crawl to the config file unless an input is set', bash, (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'action policy '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const input of ['fail-on', 'crawl'])
    assert.match(
      action,
      new RegExp(`^  ${input}:\\n.*\\n    required: false\\n    default: ''$`, 'm'),
    );
  const env = fakeCommand(dir, 'npx', 0);
  for (const [inputs, expected] of [
    [{}, ''],
    [{ FAIL_ON: 'visual', CRAWL: 'true' }, ' --crawl --fail-on visual'],
    [{ CRAWL: 'false' }, ' --no-crawl'],
  ]) {
    rmSync(env.CALLS, { force: true });
    const files = { OUT_DIR: 'out', GITHUB_OUTPUT: path.join(dir, 'outputs') };
    const result = runStep(
      'id: run-review',
      { ...env, ...files, ...inputs, URK_VERSION: '1.2.3' },
      dir,
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(env.CALLS, 'utf8').trim().split('\n'), [
      '--yes ui-review-kit@1.2.3 --version',
      '--yes ui-review-kit@1.2.3 --no-open --out out --markdown-out out/summary.md' + expected,
    ]);
  }
});

/** Writes a package that has the files of `playwright` and prints its name with its arguments. */
function fakePlaywright(folder, name) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'package.json'), '{"bin":{"playwright":"start.js"}}');
  writeFileSync(
    path.join(folder, 'start.js'),
    `console.log('${name}', ...process.argv.slice(2)); process.exit(Number(process.env.FAKE_EXIT));`,
  );
}

test('installs the browser of the Playwright that the CLI uses', bash, (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'action browser '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const install =
    process.platform === 'linux' ? 'install --with-deps chromium' : 'install chromium';
  // npx runs a command with the folder of the package on the PATH. The package is in the project
  // when that has the same version, and in a cache otherwise.
  const npx = `#!/bin/sh
    [ "$1 $2 $3" = "--yes --package ui-review-kit@1.2.3" ] || exit 9
    shift 3; PATH="$MODULES/.bin:$PATH" exec "$@"\n`;
  writeFileSync(path.join(dir, 'npx'), npx, { mode: 0o755 });
  const layouts = {
    // npm puts the packages next to each other, or the one of the CLI inside of it.
    flat: { cli: 'ui-review-kit', own: 'playwright' },
    nested: { cli: 'ui-review-kit', own: 'ui-review-kit/node_modules/playwright', other: true },
    // pnpm links the direct packages of the project only, so there is no command to run.
    linked: { cli: '.pnpm/a/node_modules/ui-review-kit', own: '.pnpm/a/node_modules/playwright' },
    linkedOther: {
      cli: '.pnpm/a/node_modules/ui-review-kit',
      own: '.pnpm/a/node_modules/playwright',
      other: true,
    },
  };
  for (const [name, { cli, own, other }] of Object.entries(layouts)) {
    const modules = path.join(dir, name, 'node_modules');
    mkdirSync(path.join(modules, '.bin'), { recursive: true });
    mkdirSync(path.join(modules, cli), { recursive: true });
    writeFileSync(path.join(modules, cli, 'package.json'), '{}');
    if (cli !== 'ui-review-kit') symlinkSync(cli, path.join(modules, 'ui-review-kit'));
    if (other) fakePlaywright(path.join(modules, 'playwright'), 'other');
    fakePlaywright(path.join(modules, own), 'own');
    for (const exit of [0, 3]) {
      const result = runStep(
        '- name: Install Playwright Chromium',
        {
          PATH: dir + path.delimiter + process.env.PATH,
          MODULES: modules,
          FAKE_EXIT: String(exit),
          URK_VERSION: '1.2.3',
        },
        dir,
      );
      assert.equal(result.stdout.trim(), `own ${install}`, name + result.stderr);
      assert.equal(result.status, exit, name);
    }
  }

  const env = fakeCommand(dir, 'npx', 0);
  const local = runStep('- name: Install Playwright Chromium', { ...env, CLI_PATH: 'c.js' }, dir);
  assert.equal(local.status, 0, local.stderr);
  assert.equal(readFileSync(env.CALLS, 'utf8').trim(), '--yes playwright ' + install);
});

test('has outputs when a step before the run fails', () => {
  const outputs = action.split('\noutputs:')[1].split('\nruns:')[0];
  assert.match(outputs, /steps\.run-review\.outputs\.status \|\| 'error' \}\}/);
  assert.match(outputs, /steps\.run-review\.outputs\.exit-code \|\| '2' \}\}/);
});

test('uploads the files that the run reported', () => {
  const upload = action.split('uses: actions/upload-artifact')[1].split('    - name:')[0];
  // An empty "out" input would lead to the root of the file system.
  assert.doesNotMatch(upload, /inputs\.out/);
  for (const output of ['report-html', 'report-json', 'summary-markdown', 'image-paths'])
    assert.ok(upload.includes('${{ steps.run-review.outputs.' + output + ' }}'), output);
});

const marker = '<!-- ui-review-kit-comment -->';
async function postSummary(summary, issues, comments = [], warning = assert.fail) {
  const script = action.split('script: |')[1].split('    - name:')[0];
  await runInNewContext('(async()=>{' + script + '})()', {
    require: () => ({ existsSync: () => true, readFileSync: () => summary }),
    process: { env: { SUMMARY_MD: 'summary.md' } },
    context: { payload: { pull_request: { number: 1 } }, repo: { owner: 'test', repo: 'test' } },
    github: { paginate: async () => comments, rest: { issues } },
    core: { warning },
  });
}

for (const size of [65536, 65537]) {
  test('handles a PR summary of ' + size + ' characters', async () => {
    const summary = marker + '\n' + 'a'.repeat(size - marker.length - 1);
    let posted;
    await postSummary(summary, {
      createComment: async ({ body }) => {
        posted = body;
      },
    });
    assert.ok(posted.startsWith(marker));
    assert.ok(posted.length <= 65536);
    if (size === 65536) assert.equal(posted, summary);
    else assert.match(posted, /truncated/i);
  });
}

test('warns when a fork cannot update an existing PR comment', async () => {
  const warnings = [];
  let target;
  await postSummary(
    marker,
    {
      updateComment: async ({ comment_id }) => {
        target = comment_id;
        throw Object.assign(new Error('Forbidden'), { status: 403 });
      },
    },
    [{ id: 9, body: marker }],
    (message) => warnings.push(message),
  );
  assert.equal(target, 9);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /HTTP 403/);
});

test(
  'uploads only images from the current comparison',
  { skip: process.platform === 'win32' },
  (t) => {
    const out = mkdtempSync(path.join(tmpdir(), 'review output '));
    t.after(() => rmSync(out, { recursive: true, force: true }));
    const output = path.join(out, 'outputs');
    const cli = path.join(out, 'cli.cjs');
    writeFileSync(cli, 'process.exit(0)');
    mkdirSync(path.join(out, 'images'));
    writeFileSync(
      path.join(out, 'images', 'compare.json'),
      JSON.stringify({ one: 'pricing-mobile' }),
    );
    writeFileSync(path.join(out, 'images', 'stale-head.png'), 'old');
    writeFileSync(path.join(out, 'report.json'), '{}');
    const script = action.split('id: run-review')[1].split('run: |')[1].split('    - name:')[0];
    const env = Object.fromEntries(
      Array.from(action.matchAll(/^ {8}([A-Z_]+): /gm), (m) => [m[1], '']),
    );
    const result = spawnSync('bash', ['-c', script], {
      env: { ...process.env, ...env, OUT_DIR: out, CLI_PATH: cli, GITHUB_OUTPUT: output },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const lines = readFileSync(output, 'utf8').split('\n');
    assert.deepEqual(
      lines.filter((l) => l.includes('/images/')),
      ['base', 'head', 'diff'].map((k) => path.join(out, 'images', 'pricing-mobile-' + k + '.png')),
    );
  },
);

for (const [scheme, expected] of [
  ['', []],
  ['dark', ['--color-scheme', 'dark']],
  ['sepia', ['--color-scheme', 'sepia']],
  ['dark; touch injected', ['--color-scheme', 'dark; touch injected']],
]) {
  test(
    'passes color-scheme ' + JSON.stringify(scheme) + ' to the CLI as one argument',
    { skip: process.platform === 'win32' },
    (t) => {
      const out = mkdtempSync(path.join(tmpdir(), 'scheme output '));
      t.after(() => rmSync(out, { recursive: true, force: true }));
      assert.match(
        action,
        /^ {2}color-scheme:\n {4}description: .*light.*dark.*\n {4}required: false\n {4}default: ''$/m,
      );
      const cli = path.join(out, 'cli.cjs');
      writeFileSync(
        cli,
        'require("node:fs").writeFileSync(__dirname + "/argv.json", JSON.stringify(process.argv.slice(2)))',
      );
      const script = action.split('id: run-review')[1].split('run: |')[1].split('    - name:')[0];
      const env = Object.fromEntries(
        Array.from(action.matchAll(/^ {8}([A-Z_]+): /gm), (m) => [m[1], '']),
      );
      assert.ok('COLOR_SCHEME' in env, 'The run step must read the input through env.');
      const result = spawnSync('bash', ['-c', script], {
        cwd: out,
        env: {
          ...process.env,
          ...env,
          OUT_DIR: out,
          CLI_PATH: cli,
          COLOR_SCHEME: scheme,
          GITHUB_OUTPUT: path.join(out, 'outputs'),
        },
        encoding: 'utf8',
      });
      assert.equal(result.status, 0, result.stderr);
      const argv = JSON.parse(readFileSync(path.join(out, 'argv.json'), 'utf8'));
      const at = argv.indexOf('--color-scheme');
      assert.deepEqual(at === -1 ? [] : argv.slice(at, at + 2), expected);
      assert.deepEqual(
        readdirSync(out).filter((name) => name === 'injected'),
        [],
      );
    },
  );
}

test(
  'reports an error when the built CLI rejects the color scheme',
  { skip: process.platform === 'win32' },
  (t) => {
    const out = mkdtempSync(path.join(tmpdir(), 'scheme error '));
    t.after(() => rmSync(out, { recursive: true, force: true }));
    const script = action.split('id: run-review')[1].split('run: |')[1].split('    - name:')[0];
    const env = Object.fromEntries(
      Array.from(action.matchAll(/^ {8}([A-Z_]+): /gm), (m) => [m[1], '']),
    );
    const output = path.join(out, 'outputs');
    const result = spawnSync('bash', ['-c', script], {
      env: {
        ...process.env,
        ...env,
        BASE_URL: 'http://127.0.0.1:9',
        HEAD_URL: 'http://127.0.0.1:9',
        OUT_DIR: out,
        CLI_PATH: 'packages/cli/dist/index.js',
        COLOR_SCHEME: 'sepia',
        GITHUB_OUTPUT: output,
      },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout + result.stderr, /"--color-scheme" must be "light" or "dark"/);
    assert.deepEqual(readFileSync(output, 'utf8').trim().split('\n').slice(0, 2), [
      'status=error',
      'exit-code=2',
    ]);
  },
);

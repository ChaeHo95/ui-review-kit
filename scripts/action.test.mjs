import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

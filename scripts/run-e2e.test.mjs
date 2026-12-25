import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { deleteFolder } from './delete-folder.mjs';
import { E2E_SCRIPTS, parseConcurrency, runE2e } from './run-e2e.mjs';

function fixture(t, files) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'run-e2e-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const [name, source] of Object.entries(files)) writeFileSync(path.join(cwd, name), source);
  const lines = [];
  return {
    cwd,
    lines,
    run: (concurrency) =>
      runE2e(
        Object.keys(files).map((file) => ({ file })),
        { concurrency, cwd, log: (line) => lines.push(line) },
      ),
  };
}

test('lists every end-to-end script once', () => {
  const listed = E2E_SCRIPTS.map(({ file }) => path.basename(file));
  const present = readdirSync('scripts').filter((name) => /^e2e-.*\.mjs$/.test(name));
  assert.deepEqual([...listed].sort(), [...present, 'action.test.mjs'].sort());
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(scripts['test:e2e'], 'node scripts/run-e2e.mjs');
});

test('reads the number of parallel scripts', () => {
  assert.equal(parseConcurrency(undefined, 12), 6);
  assert.equal(parseConcurrency('', 1), 2);
  assert.equal(parseConcurrency('1', 12), 1);
  for (const value of ['0', '-1', '1.5', 'many'])
    assert.throws(() => parseConcurrency(value), /E2E_CONCURRENCY/);
});

test('fails with the log of the failed script and still runs the others', async (t) => {
  const { lines, run } = fixture(t, {
    'broken.mjs': "console.log('step one'); console.error('fixture broke'); process.exit(3);",
    'fine.mjs': "console.log('quiet success');",
    'killed.mjs': "process.kill(process.pid, 'SIGKILL');",
  });
  assert.equal(await run(1), 1);
  const text = lines.join('\n');
  assert.match(text, /FAIL broken\.mjs \(exit 3/);
  assert.match(text, /--- Log of broken\.mjs ---\nstep one\nfixture broke/);
  assert.match(text, /pass fine\.mjs/);
  assert.doesNotMatch(text, /quiet success/);
  assert.match(text, /FAIL killed\.mjs/);
  assert.match(text, /2 of 3 end-to-end scripts failed: broken\.mjs, killed\.mjs/);
});

test('runs scripts at the same time in separate temporary folders', async (t) => {
  // Each script waits for the file of the other, so a run one after another cannot pass.
  const meet = (own, other) => `
    import { existsSync, writeFileSync } from 'node:fs';
    import { tmpdir } from 'node:os';
    writeFileSync('${own}.txt', tmpdir());
    const end = Date.now() + 10000;
    while (!existsSync('${other}.txt')) {
      if (Date.now() > end) process.exit(1);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }`;
  const { cwd, lines, run } = fixture(t, { 'a.mjs': meet('a', 'b'), 'b.mjs': meet('b', 'a') });
  assert.equal(await run(2), 0, lines.join('\n'));
  const dirs = ['a', 'b'].map((name) => readFileSync(path.join(cwd, `${name}.txt`), 'utf8'));
  assert.notEqual(dirs[0], dirs[1]);
  for (const dir of dirs) assert.equal(existsSync(dir), false);
});

test('deletes a folder that a program still uses', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'run-e2e-'));
  const script = "console.log('ready'); setTimeout(() => {}, 500)";
  const program = spawn(process.execPath, ['-e', script], { cwd: folder });
  await once(program.stdout, 'data');
  await deleteFolder(folder);
  assert.equal(existsSync(folder), false);
});

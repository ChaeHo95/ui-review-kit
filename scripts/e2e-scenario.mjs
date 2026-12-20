import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

test('applies role state and steps independently to both sides of a comparison', async (t) => {
  const cwd = mkdtempSync(path.resolve('node_modules/scenario-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const urls = [];
  for (const color of ['red', 'blue']) {
    const s = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end(
        `<!doctype html><button onclick="document.querySelector('dialog').showModal()">Open</button><dialog style="width:180px;height:120px;background:${color}">Details</dialog><script>document.body.id=localStorage.getItem('test')?'member':'guest'</script>`,
      );
    });
    s.listen(0, '127.0.0.1');
    await once(s, 'listening');
    t.after(() => s.close());
    urls.push('http://127.0.0.1:' + s.address().port);
  }
  writeFileSync(
    path.join(cwd, 'state.json'),
    JSON.stringify({
      cookies: [],
      origins: urls.map((origin) => ({
        origin,
        localStorage: [{ name: 'test', value: 'private-fixture' }],
      })),
    }),
  );
  const run = async (roles, code) => {
    writeFileSync(
      path.join(cwd, 'plan.json'),
      JSON.stringify({ base: urls[0], head: urls[1], roles }),
    );
    const r = await promisify(execFile)(
      process.execPath,
      [path.resolve('packages/cli/dist/index.js'), 'scenario', 'plan.json', '--out', 'runs'],
      { cwd, timeout: 55000 },
    ).catch((e) => e);
    assert.equal(r.code ?? 0, code, r.stderr);
    assert.doesNotMatch(r.stdout + r.stderr, /private-fixture|base64/);
    return JSON.parse(r.stdout);
  };
  const guest = { name: 'guest', steps: [{ action: 'visible', selector: '#guest' }] };
  const member = {
    name: 'member',
    storageState: 'state.json',
    steps: [
      { action: 'visible', selector: '#member' },
      { action: 'click', selector: 'button' },
      { action: 'visible', selector: 'dialog[open]' },
    ],
  };
  const plan = await run([member, guest], 1);
  assert.deepEqual(
    plan.results.map((x) => x.exitCode),
    [1, 0],
  );
  for (const item of plan.results)
    assert.ok(existsSync(path.join(cwd, 'runs', item.role, 'report.html')));
  assert.equal((await run([guest, guest], 2)).exitCode, 2);
  assert.equal((await run([{ name: '../bad' }], 2)).exitCode, 2);
  assert.equal(
    (await run([{ name: 'broken', steps: [{ action: 'visible', selector: '[' }] }], 2)).exitCode,
    2,
  );
});

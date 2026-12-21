import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

test('checks a project policy against a live page and a static JSX import', async (t) => {
  const cwd = mkdtempSync(path.resolve('node_modules/policy-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-qm',
      'init',
      '--allow-empty',
    ],
    { cwd },
  );
  mkdirSync(path.join(cwd, 'node_modules'));
  symlinkSync(
    process.argv[2] ?? path.resolve('packages/cli'),
    path.join(cwd, 'node_modules/ui-review-kit'),
    'junction',
  );
  writeFileSync(
    path.join(cwd, 'Controls.tsx'),
    'import {Button as Save} from \'./ui\';\nconst a=<Save id="save"/>;\nconst b=<button id="cancel"/>;',
  );
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(
      '<style>:root{--accent:#123456}#save{color:var(--accent)}</style><button id="save">Save</button><button id="cancel">Cancel</button><div id="duplicate"></div><div id="duplicate"></div>',
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  async function run(ids, expected) {
    const rules = ids.map((id) => ({
      id,
      source: './ui',
      imported: 'Button',
      token: '--accent',
      property: 'color',
    }));
    writeFileSync(
      path.join(cwd, 'policy.json'),
      JSON.stringify({ url: 'http://127.0.0.1:' + server.address().port, rules }),
    );
    const response = await promisify(execFile)(
      process.execPath,
      [
        process.argv[2]
          ? path.join(process.argv[2], 'dist/skills/ui-review-kit/scripts/design-evidence.mjs')
          : path.resolve('scripts/design-evidence.mjs'),
        'HEAD',
        '--policy',
        'policy.json',
      ],
      { cwd, timeout: 25000 },
    ).catch((e) => e);
    assert.equal(response.code ?? 0, expected, response.stderr);
    return JSON.parse(response.stdout).checks;
  }
  const [ok] = await run(['save'], 0);
  assert.deepEqual(ok.locations, ['Controls.tsx:2']);
  const [bad] = await run(['cancel'], 1);
  assert.equal(bad.component, 'fail');
  assert.equal(bad.color, 'fail');
  if (!process.argv[2] || process.argv[3] === 'patch') {
    for (const [tag, expected] of [
      ['Save.Icon', 2],
      ['UI.Button.Icon', 2],
      ['UI.Button', 0],
    ]) {
      writeFileSync(
        path.join(cwd, 'Controls.tsx'),
        `import {Button as Save} from './ui';import * as UI from './ui';const a=<${tag} id="save"/>;`,
      );
      const [check] = await run(['save'], expected);
      assert.equal(check.component, expected === 0 ? 'pass' : 'unverified');
    }
  }
  const unknown = await run(['absent', 'duplicate'], 2);
  assert.ok(unknown.every((item) => item.status === 'unverified'));
});

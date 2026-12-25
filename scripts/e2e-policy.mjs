import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { deleteFolder } from './delete-folder.mjs';

test('checks a project policy against a live page and a static JSX import', async (t) => {
  const cwd = mkdtempSync(path.resolve('node_modules/policy-'));
  t.after(() => deleteFolder(cwd));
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
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (req.url === '/current' || req.url === '/hash') {
      res.end(
        '<style>body{color:blue}button{--accent:currentColor;color:red;background-color:currentColor}</style><button id="save">Save</button>' +
          (req.url === '/hash'
            ? '<script>location.replace("#/login?next=private-fixture")</script>'
            : ''),
      );
      return;
    }
    if (req.url === '/theme') {
      res.end(
        '<style>span { color-scheme: light } #save { color-scheme: dark; --accent: var(--missing, light-dark(red, blue)); color: var(--accent) }</style><button id="save">Save</button>',
      );
      return;
    }
    if (['/late', '/role', '/hidden'].includes(req.url)) {
      res.end(
        `<style>:root{--primary:#123456;--accent:var(--missing,var(--primary))}button{color:var(--accent)}</style><main></main><script>setTimeout(()=>{${req.url === '/role' ? "history.replaceState({},'', '/login');" : ''}document.querySelector('main').innerHTML='<button id="save" style="opacity:${req.url === '/hidden' ? 0 : 1}">Save</button>'},${req.url === '/hidden' ? 0 : 450})</script>`,
      );
      return;
    }
    res.end(
      '<style>:root{--accent:#123456;--강조색:var(--accent)}#save{color:var(--accent)}</style><button id="save">Save</button><button id="cancel">Cancel</button><div id="duplicate"></div><div id="duplicate"></div>',
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  let lastStderr = '';
  async function run(ids, expected, route = '/', property = 'color', token = '--accent') {
    const rules = ids.map((id) => ({
      id,
      source: './ui',
      imported: 'Button',
      token,
      property,
    }));
    writeFileSync(
      path.join(cwd, 'policy.json'),
      JSON.stringify({ url: 'http://127.0.0.1:' + server.address().port + route, rules }),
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
    lastStderr = response.stderr;
    if (route === '/role' || route === '/hash#/workspace') {
      assert.doesNotMatch(response.stderr, /private-fixture/);
      assert.equal(response.stdout, '');
      assert.match(response.stderr, /Design check failed/);
      return;
    }
    return JSON.parse(response.stdout).checks;
  }
  const [ok] = await run(['save'], 0);
  assert.deepEqual(ok.locations, ['Controls.tsx:2']);
  if (!process.argv[2] || process.argv.includes('theme')) {
    const [themed] = await run(['save'], 0, '/theme');
    assert.equal(themed.color, 'pass');
  }
  if (!process.argv[2] || process.argv.includes('policy-context')) {
    const [foreground] = await run(['save'], 1, '/current');
    assert.equal(foreground.color, 'fail');
    const [background] = await run(['save'], 0, '/current', 'background-color');
    assert.equal(background.color, 'pass');
    await run(['save'], 2, '/hash#/workspace', 'background-color');
  }
  const [bad] = await run(['cancel'], 1);
  assert.equal(bad.component, 'fail');
  assert.equal(bad.color, 'fail');
  if (!process.argv[2] || process.argv.includes('ready')) {
    const [late] = await run(['save'], 0, '/late');
    assert.equal(late.status, 'pass');
    const [hidden] = await run(['save'], 2, '/hidden');
    assert.equal(hidden.color, 'unverified');
    await run(['save'], 2, '/role');
    writeFileSync(
      path.join(cwd, 'Controls.tsx'),
      'import {Button as Save} from \'./ui\'; function Wrapper(props){return <Save {...props}/>};const a=<Wrapper id="save"/>;',
    );
    const [wrapped] = await run(['save'], 2);
    assert.equal(wrapped.component, 'unverified');
    writeFileSync(
      path.join(cwd, 'Controls.tsx'),
      'import {Button as Save} from \'./barrel\';const a=<Save id="save"/>;',
    );
    const [other] = await run(['save'], 1);
    assert.equal(other.component, 'fail');
  }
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
  if (!process.argv[2] || process.argv.includes('token-name')) {
    writeFileSync(
      path.join(cwd, 'Controls.tsx'),
      "import { Button } from './ui'; const a=<Button id='save'/>;",
    );
    const [check] = await run(['save'], 0, '/', 'color', '--강조색');
    assert.equal(check.color, 'pass');
  }
  if (!process.argv[2] || process.argv.includes('namespace-alias')) {
    writeFileSync(
      path.join(cwd, 'Controls.tsx'),
      "import * as UI from './ui'; const Save = UI.Button; const a=<Save id='save'/>;",
    );
    const [check] = await run(['save'], 0);
    assert.equal(check.component, 'pass');
  }
  if (!process.argv[2] || process.argv.includes('parser')) {
    // TypeScript 7 exports only its version from the package entry point.
    const stub = path.join(cwd, 'node_modules/typescript');
    mkdirSync(stub);
    writeFileSync(path.join(stub, 'package.json'), '{"version":"7.1.2","main":"index.js"}');
    writeFileSync(path.join(stub, 'index.js'), "exports.version = '7.1.2';");
    const [check] = await run(['save'], 2);
    assert.equal(check.component, 'unverified');
    assert.equal(check.color, 'pass');
    assert.match(lastStderr, /needs the compiler API of TypeScript 5, 6 or 7/);
    rmSync(stub, { recursive: true });
    // The published TypeScript 7 serves that API from its native binary.
    symlinkSync(realpathSync('node_modules/typescript-7'), stub, 'junction');
    const [native] = await run(['save'], 0);
    assert.equal(native.component, 'pass');
    assert.deepEqual(native.locations, ['Controls.tsx:1']);
    rmSync(stub, { recursive: true });
  }
  const unknown = await run(['absent', 'duplicate'], 2);
  assert.ok(unknown.every((item) => item.status === 'unverified'));
});

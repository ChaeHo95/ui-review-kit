import { checkReportHttp } from './check-report-http.mjs';
import { deleteFolder } from './delete-folder.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { availableParallelism } from 'node:os';
import { once } from 'node:events';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

// Each part drives its own browsers and mostly waits for pages, so a few can run at once.
const concurrency = availableParallelism() >= 8 ? 5 : 3;
const name = 'applies role state and steps independently to both sides of a comparison';

test(name, { concurrency }, async (t) => {
  const cli = path.resolve(process.argv[2] ?? 'packages/cli', 'dist/index.js');
  const urls = [];
  for (const color of ['red', 'blue']) {
    const s = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html');
      if (_req.url === '/settings') {
        res.end(`<!doctype html><button>Settings</button><script>
          const role=localStorage.getItem('admin')?'admin':localStorage.getItem('test')?'member':'guest';
          document.body.id=role;
          document.querySelector('button').onclick=()=>{
            const expired=role==='member' && ${color === 'blue'};
            if(expired) localStorage.removeItem('test');
            const screen=expired||role==='guest'?'sign-in':role+'-settings';
            document.body.innerHTML='<main id="'+screen+'">'+screen+'</main>';
          };
        </script>`);
        return;
      }
      if (_req.url === '/account') {
        res.end(`<!doctype html><button>Continue</button><script>
          const member=!!localStorage.getItem('test');
          document.body.id=member?'member':'guest';
          document.querySelector('button').onclick=()=>{
            if(member && ${color === 'blue'}) location.hash='/sign-in';
            document.body.innerHTML='<main>Account</main>';
          };
        </script>`);
        return;
      }
      if (_req.url === '/scheme') {
        res.end(
          `<!doctype html><style>body{background:#fff}${color === 'blue' ? '@media (prefers-color-scheme: dark){body{background:#000080}}' : ''}</style><main id="scheme">Scheme</main>`,
        );
        return;
      }
      if (_req.url === '/overlay') {
        res.end(`<!doctype html><button id="open">Open</button><span id="tip" hidden>Tip</span>
          <dialog id="panel"><input id="name"><button id="admin-only" hidden>Admin</button><p id="echo"></p></dialog>
          <script>
            const byId = (id) => document.getElementById(id);
            byId('open').onmouseenter = () => { byId('tip').hidden = false; };
            byId('open').onclick = () => byId('panel').showModal();
            byId('name').oninput = () => { byId('echo').textContent = 'typed ' + byId('name').value.length; };
          </script>`);
        return;
      }
      if (_req.url === '/token') {
        // The page never shows the header, so a leak could only come from the tool.
        const id =
          _req.headers.authorization === 'Bearer private-fixture-header' ? 'member' : 'guest';
        res.end(`<!doctype html><main id="${id}">Token page</main>`);
        return;
      }
      if (_req.url === '/restricted' || _req.url === '/opened') {
        res.statusCode = _req.url === '/restricted' || color === 'red' ? 403 : 200;
        res.end('<!doctype html><main id="notice">Access notice</main>');
        return;
      }
      if (_req.url === '/expired-view') {
        res.end(
          '<!doctype html><main id="private-fixture">Member</main><script>setTimeout(()=>{document.body.innerHTML="<main>Sign in</main>"},300)</script>',
        );
        return;
      }
      res.end(
        `<!doctype html><span class="marker" style="position:absolute;width:1px;height:1px"></span>${color === 'blue' ? '<span class="marker" hidden></span>' : ''}<button onclick="document.querySelector('dialog').showModal()">Open</button><dialog style="width:180px;height:120px;background:${color}">Details</dialog><script>document.body.id=localStorage.getItem('test')?'member':'guest'</script>`,
      );
    });
    s.listen(0, '127.0.0.1');
    await once(s, 'listening');
    t.after(() => s.close());
    urls.push('http://127.0.0.1:' + s.address().port);
  }
  // Every part has its own folder, because each run writes the same plan and output names.
  const setup = (t) => {
    const cwd = mkdtempSync(path.resolve('node_modules/scenario-'));
    t.after(() => deleteFolder(cwd));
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
    const run = async (roles, code, route = '/', flags = [], env = {}) => {
      writeFileSync(
        path.join(cwd, 'plan.json'),
        JSON.stringify({
          base: urls[0],
          head: urls[1],
          ...(typeof route === 'string' ? { route } : route),
          roles,
        }),
      );
      const r = await promisify(execFile)(
        process.execPath,
        [cli, 'scenario', 'plan.json', '--out', 'runs', ...flags],
        { cwd, timeout: 55000, env: { ...process.env, ...env } },
      ).catch((e) => e);
      assert.equal(r.code ?? 0, code, r.stderr);
      assert.doesNotMatch(r.stdout + r.stderr, /private-fixture|base64/);
      return JSON.parse(r.stdout);
    };
    return { cwd, run };
  };
  // Without arguments every part runs. A check of a published version names the parts it supports.
  const parts = [];
  const part = (tag, check) => {
    if (process.argv[2] && tag !== 'core' && !process.argv.includes(tag)) return;
    parts.push(t.test(tag, (t) => check(setup(t))));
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
  // The longest part starts first.
  part('core', async ({ cwd, run }) => {
    const plan = await run([member, guest], 1);
    assert.deepEqual(
      plan.results.map((x) => x.exitCode),
      [1, 0],
    );
    for (const item of plan.results)
      assert.ok(existsSync(path.join(cwd, 'runs', item.role, 'report.html')));
    const current = path.join(cwd, 'runs/member/report.json');
    const history = await promisify(execFile)(
      process.execPath,
      [cli, 'history', path.join(cwd, 'runs/guest/report.json'), current],
      { cwd, timeout: 15000 },
    );
    assert.equal(JSON.parse(history.stdout).history[1].delta.newVisualChanges, 1);
    await checkReportHttp(cli, current);
    assert.equal((await run([guest, guest], 2)).exitCode, 2);
    assert.equal((await run([{ name: '../bad' }], 2)).exitCode, 2);
    const broken = await run(
      [
        {
          name: 'broken',
          steps: [
            { action: 'visible', selector: '#guest' },
            { action: 'click', selector: '[private-fixture' },
          ],
        },
        guest,
      ],
      2,
    );
    assert.equal(broken.results[1].exitCode, 0);
    if (process.argv[2] && !process.argv.includes('diagnostics')) return;
    const failure = broken.results[0].failure;
    assert.equal(failure.side, 'base');
    assert.equal(failure.step, 2);
    assert.equal(failure.action, 'click');
    assert.equal(failure.reason, 'STEP_FAILED');
    assert.ok(failure.hint);
    const mismatch = await run(
      [{ name: 'partial', steps: [{ action: 'visible', selector: '.marker' }] }],
      2,
    );
    assert.equal(mismatch.results[0].failure.side, 'head');
    assert.equal(mismatch.results[0].failure.step, 1);
    writeFileSync(path.join(cwd, 'expired.json'), JSON.stringify({ cookies: [], origins: [] }));
    const coverage = !process.argv[2] || process.argv.includes('coverage');
    if (coverage) {
      const unchecked = await run(
        [
          { name: 'unchecked', storageState: 'expired.json' },
          {
            ...guest,
            name: 'clicked',
            steps: [...guest.steps, { action: 'click', selector: 'button' }],
          },
          guest,
        ],
        1,
      );
      assert.deepEqual(
        unchecked.results.map((item) => item.exitCode),
        [0, 1, 0],
      );
      for (const { role, review } of unchecked.results.slice(0, 2)) {
        assert.match(review.checks[0].captureWarnings?.join(' ') ?? '', /final visible step/i);
        assert.doesNotMatch(review.nextSteps.join(' '), /no action needed/i);
        for (const ext of ['json', 'html']) {
          const file = path.join(cwd, 'runs', role, 'report.' + ext);
          assert.match(readFileSync(file, 'utf8'), /final visible step/i);
        }
      }
      assert.doesNotMatch(JSON.stringify(unchecked.results[2]), /final visible step/i);
      assert.doesNotMatch(JSON.stringify(plan.results[0]), /final visible step/i);
    }
    const expired = await run([{ ...member, storageState: 'expired.json' }], 2);
    assert.equal(expired.results[0].failure.reason, 'TIMEOUT');
    assert.equal(expired.results[0].failure.step, 1);
    assert.equal(expired.results[0].failure.side, 'base');
    if (coverage) {
      assert.match(expired.results[0].failure.hint, /test state/i);
      assert.equal(expired.results[0].review, undefined);
    }
  });
  part('color-scheme', async ({ cwd, run }) => {
    const roles = [{ name: 'scheme', steps: [{ action: 'visible', selector: '#scheme' }] }];
    const changed = (report) => report.results[0].review.checks[0].visual.changed;
    assert.equal(changed(await run(roles, 0, '/scheme')), false);
    assert.equal(changed(await run(roles, 1, '/scheme', ['--color-scheme', 'dark'])), true);
    assert.match(
      (await run(roles, 2, '/scheme', ['--color-scheme', 'sepia'])).error,
      /color-scheme/,
    );
    const config = path.join(cwd, 'ui-review-kit.config.json');
    try {
      // A scenario takes this one key from the config and still ignores the rest.
      writeFileSync(config, JSON.stringify({ colorScheme: 'dark', storageState: 'missing.json' }));
      assert.equal(changed(await run(roles, 1, '/scheme')), true);
      assert.equal(changed(await run(roles, 0, '/scheme', ['--color-scheme', 'light'])), false);
      writeFileSync(config, JSON.stringify({ colorScheme: 'sepia' }));
      assert.match((await run(roles, 2, '/scheme')).error, /colorScheme/);
    } finally {
      rmSync(config, { force: true });
    }
  });
  part('overlay-steps', async ({ run }) => {
    const steps = [
      { action: 'hover', selector: '#open' },
      { action: 'visible', selector: '#tip' },
      { action: 'click', selector: '#open' },
      { action: 'visible', selector: 'dialog[open]' },
      { action: 'fill', selector: '#name', value: 'private-fixture' },
      { action: 'visible', selector: '#echo' },
      { action: 'hidden', selector: '#admin-only' },
      { action: 'press', key: 'Escape' },
      { action: 'hidden', selector: 'dialog[open]' },
      { action: 'visible', selector: '#open' },
      { action: 'hidden', selector: '#admin-only' },
    ];
    const overlay = await run([{ name: 'overlay', steps }], 0, '/overlay');
    assert.equal(overlay.results[0].exitCode, 0);
    assert.equal(overlay.results[0].review.checks[0].captureWarnings, undefined);
    // A plan that ends with a key press has not confirmed the screen it leaves behind.
    const open = await run([{ name: 'unconfirmed', steps: steps.slice(0, 8) }], 0, '/overlay');
    assert.match(
      open.results[0].review.checks[0].captureWarnings?.join(' ') ?? '',
      /final visible step/i,
    );
    for (const step of [
      { action: 'press' },
      { action: 'press', key: 'Escape; rm' },
      { action: 'fill', selector: '#name' },
      { action: 'hidden' },
      { action: 'hover', selector: '#open', value: 'x' },
    ]) {
      assert.equal((await run([{ name: 'invalid', steps: [step] }], 2, '/overlay')).exitCode, 2);
    }
  });
  part('routes', async ({ cwd, run }) => {
    // One role covers every route and viewport in one report under its own folder.
    const steps = [{ action: 'visible', selector: 'button' }];
    const plan = { routes: ['/settings', '/account'], viewports: ['mobile', 'tablet:768x1024'] };
    const wide = await run([{ name: 'wide', steps }], 0, plan);
    assert.deepEqual(
      wide.results[0].review.checks.map((check) => [check.route, check.viewport]),
      [
        ['/settings', 'mobile'],
        ['/settings', 'tablet'],
        ['/account', 'mobile'],
        ['/account', 'tablet'],
      ],
    );
    assert.ok(existsSync(path.join(cwd, 'runs/wide/report.html')));
    // A failed step names the check it belongs to.
    const scheme = [{ action: 'visible', selector: '#scheme' }];
    const partial = await run([{ name: 'partial', steps: scheme }], 2, {
      ...plan,
      routes: ['/scheme', '/account'],
    });
    assert.equal(partial.results[0].failure.route, '/account');
    assert.equal(partial.results[0].failure.viewport, 'mobile');
    for (const invalid of [
      { route: '/', routes: ['/account'] },
      { viewport: 'mobile', viewports: ['desktop'] },
      { routes: [] },
      { routes: ['/', '/'] },
      { routes: ['/a,/b'] },
      { viewports: [] },
      { viewports: ['wide'] },
      { viewports: ['tablet:768x1024', 'tablet:800x900'] },
    ])
      assert.match((await run([guest], 2, invalid)).error, /does not match the format/);
  });
  part('plan-errors', async ({ cwd, run }) => {
    const secret = [{ action: 'fill', selector: '#a', value: 'private-fixture', extra: 1 }];
    const { error } = await run([guest, { name: 'member', expectedStatus: 302, steps: secret }], 2);
    assert.match(
      error,
      /roles\[1\]\.expectedStatus: .*roles\[1\]\.steps\[0\]: has an unknown field/,
    );
    const raw = async (name) =>
      JSON.parse(
        (
          await promisify(execFile)(process.execPath, [cli, 'scenario', name, '--out', 'runs'], {
            cwd,
          }).catch((e) => e)
        ).stdout,
      );
    writeFileSync(path.join(cwd, 'cut.json'), '{\n  "value": private-fixture');
    const cut = await raw('cut.json');
    assert.equal(cut.exitCode, 2);
    assert.match(cut.error, /not valid JSON/);
    assert.doesNotMatch(cut.error, /private-fixture|cut\.json/);
    assert.match((await raw('absent.json')).error, /does not exist/);
  });
  part('failed-save', async ({ run }) => {
    // The page was compared, so the state file and the steps are not the problem.
    const { results } = await run([guest], 2, '/', [], {
      NODE_OPTIONS: '--import=' + new URL('stop-moves.mjs', import.meta.url),
      STOP_MOVES: 'new-1$',
    });
    assert.match(results[0].error, /^EPERM: operation not permitted, rename/);
  });
  part('header-env', async ({ cwd, run }) => {
    process.env.E2E_MEMBER_TOKEN = 'Bearer private-fixture-header';
    const visible = (id) => [{ action: 'visible', selector: '#' + id }];
    const { results, indexHtmlPath } = await run(
      [
        { name: 'guest', steps: visible('guest') },
        {
          name: 'member',
          headerEnv: { Authorization: 'E2E_MEMBER_TOKEN' },
          steps: visible('member'),
        },
        {
          name: 'unset',
          headerEnv: { Authorization: 'E2E_UNSET_TOKEN' },
          steps: visible('member'),
        },
      ],
      2,
      '/token',
    );
    assert.deepEqual(
      results.map((result) => result.exitCode),
      [0, 0, 2],
    );
    assert.match(results[2].error, /E2E_UNSET_TOKEN/);
    assert.equal(existsSync(path.join(cwd, 'runs/unset')), false);
    const index = readFileSync(indexHtmlPath, 'utf8');
    for (const role of ['guest', 'member']) {
      const link = `./${role}/report.html`;
      assert.ok(index.includes(`href="${link}"`));
      assert.ok(existsSync(path.join(path.dirname(indexHtmlPath), link)));
    }
    assert.ok(!index.includes('./unset/'));
    for (const file of ['index.html', 'member/report.json', 'member/report.html'])
      assert.doesNotMatch(readFileSync(path.join(cwd, 'runs', file), 'utf8'), /private-fixture/);
    // A plain value in the plan stays invalid.
    const plain = { name: 'plain', headers: { Authorization: 'private-fixture-header' } };
    assert.match((await run([plain], 2, '/token')).error, /unknown field/);
    delete process.env.E2E_MEMBER_TOKEN;
  });
  part('expected-status', async ({ cwd, run }) => {
    const steps = [{ action: 'visible', selector: '#notice' }];
    const role = { name: 'restricted', steps, expectedStatus: 403 };
    const notice = /returned HTTP 403/;
    const warnings = (result) => result.review.checks[0].captureWarnings?.join(' ') ?? '';
    // An expected refusal passes without the access warning.
    const refused = await run([role], 0, '/restricted');
    assert.equal(refused.results[0].statusMismatches, undefined);
    assert.doesNotMatch(warnings(refused.results[0]), notice);
    // Without an expectation the warning stays and the exit code does not change.
    const unset = await run([{ name: 'unset', steps }], 0, '/restricted');
    assert.match(warnings(unset.results[0]), notice);
    // A page that opened to the role in the new build fails and keeps its evidence.
    const opened = await run([role], 1, '/opened');
    assert.deepEqual(opened.results[0].statusMismatches, [
      { route: '/opened', viewport: 'desktop', side: 'head', expected: 403, actual: 200 },
    ]);
    assert.equal(opened.results[0].exitCode, 1);
    assert.match(warnings(opened.results[0]), /Head only: .*HTTP 200.*expected HTTP 403/);
    assert.match(
      readFileSync(path.join(cwd, 'runs/restricted/report.json'), 'utf8'),
      /expected HTTP 403/,
    );
    for (const expectedStatus of [99, 302, 600, '403'])
      assert.equal((await run([{ ...role, expectedStatus }], 2, '/restricted')).exitCode, 2);
  });
  part('state-file', async ({ cwd, run }) => {
    // A damaged state file fails its own role with the reason and leaves the next role alone.
    writeFileSync(
      path.join(cwd, 'cut.json'),
      '{"cookies":[{"name":"sid","value":"private-fixture"',
    );
    const damaged = await run([{ ...member, name: 'damaged', storageState: 'cut.json' }, guest], 2);
    assert.deepEqual(
      damaged.results.map((item) => item.exitCode),
      [2, 0],
    );
    assert.match(damaged.results[0].error, /Storage state file is not valid JSON/);
    assert.match(damaged.results[0].error, /Save the signed-in state again/);
    assert.doesNotMatch(damaged.results[0].error, /cut\.json/);
  });
  part('final-marker', async ({ cwd, run }) => {
    const stale = await run(
      [{ name: 'stale', steps: [{ action: 'visible', selector: '#private-fixture' }] }],
      0,
      '/expired-view',
    );
    const warning = /final visible step could not be confirmed/;
    assert.match(stale.results[0].review.checks[0].captureWarnings?.join(' ') ?? '', warning);
    for (const file of ['report.json', 'report.html']) {
      const content = readFileSync(path.join(cwd, 'runs/stale', file), 'utf8');
      assert.match(content, warning);
      assert.doesNotMatch(content, /private-fixture/);
    }
  });
  part('role-route', async ({ run }) => {
    const roles = [member, guest].map((role) => ({
      ...role,
      steps: [
        role.steps[0],
        { action: 'click', selector: 'button' },
        { action: 'visible', selector: 'main' },
      ],
    }));
    const account = await run(roles, 0, '/account');
    const [changed, stable] = account.results;
    assert.deepEqual(
      account.results.map((r) => r.role),
      ['member', 'guest'],
    );
    assert.ok(changed.review.checks.length > 0);
    for (const check of changed.review.checks) {
      assert.match(check.captureWarnings?.join(' ') ?? '', /Head only: .*hash/i);
    }
    assert.doesNotMatch(JSON.stringify(stable.review), /Head only:|hash route changed/i);
  });
  part('role-expiry', async ({ cwd, run }) => {
    writeFileSync(
      path.join(cwd, 'admin.json'),
      JSON.stringify({
        cookies: [],
        origins: urls.map((origin) => ({
          origin,
          localStorage: [{ name: 'admin', value: 'private-fixture' }],
        })),
      }),
    );
    const roles = [member, { name: 'admin', storageState: 'admin.json' }, guest].map((role) => ({
      ...role,
      steps: [
        { action: 'visible', selector: '#' + role.name },
        { action: 'click', selector: 'button' },
        {
          action: 'visible',
          selector: role.name === 'guest' ? '#sign-in' : '#' + role.name + '-settings',
        },
      ],
    }));
    const settings = await run(roles, 2, '/settings');
    assert.deepEqual(
      settings.results.map((r) => [r.role, r.exitCode]),
      [
        ['member', 2],
        ['admin', 0],
        ['guest', 0],
      ],
    );
    const [failed, ...completed] = settings.results;
    assert.equal(failed.review, undefined);
    assert.equal(failed.failure.side, 'head');
    assert.equal(failed.failure.step, 3);
    assert.equal(failed.failure.action, 'visible');
    assert.equal(failed.failure.reason, 'TIMEOUT');
    assert.match(failed.failure.hint, /test state/i);
    for (const result of completed) {
      assert.ok(result.review.checks.length > 0);
      assert.equal(result.failure, undefined);
      assert.doesNotMatch(
        readFileSync(path.join(cwd, 'runs', result.role, 'report.json'), 'utf8'),
        /private-fixture/,
      );
    }
  });
  await Promise.all(parts);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { once } from 'node:events';
import {
  writeFileSync,
  readdirSync,
  mkdirSync,
  renameSync,
  realpathSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  existsSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { availableParallelism, tmpdir } from 'node:os';
import { deleteFolder } from './delete-folder.mjs';

// Each part writes to its own folder and mostly waits for pages, so a few can run at once.
const concurrency = availableParallelism() >= 8 ? 5 : 2;
const name = 'audits real pages, separates review prompts, and builds a self-contained report';

test(name, { concurrency }, async (t) => {
  const cli = path.resolve(process.argv[2] ?? 'packages/cli', 'dist/index.js');
  let attempts = 0;
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    if (req.url === '/app') {
      res.end(
        '<!doctype html><html lang="en"><title>App</title><main>Sign in</main><img src="/broken.svg" alt="Sample"><script>location.replace("#/login?next=private-fixture")</script></html>',
      );
      return;
    }
    if (req.url === '/hold') {
      server.emit('held', res);
      return;
    }
    if (req.url === '/lazy' || req.url === '/broken') {
      res.end(
        `<!doctype html><html lang="en"><title>Capture</title><main><h1>Image</h1><img src="${req.url}.svg" loading="lazy" alt="Sample" style="position:absolute;top:6000px;left:0;width:64px;height:64px"></main></html>`,
      );
      return;
    }
    if (req.url === '/lazy.svg') {
      res.setHeader('content-type', 'image/svg+xml');
      setTimeout(
        () =>
          res.end(
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="red"/></svg>',
          ),
        250,
      );
      return;
    }
    if (req.url === '/broken.svg') {
      res.writeHead(404).end();
      return;
    }
    if (req.url === '/hang') return;
    if (req.url === '/busy') {
      res.end(
        '<!doctype html><html lang="en"><title>Busy</title><main><h1>Busy</h1></main><script>setTimeout(()=>{const request=new XMLHttpRequest();request.open("GET","/hang",false);request.send()},300)</script></html>',
      );
      return;
    }
    if (['/late', '/move', '/pending'].includes(req.url)) {
      const script =
        req.url === '/move'
          ? "history.replaceState({},'', '/sign-in')"
          : req.url === '/pending'
            ? "fetch('/hang')"
            : "document.querySelector('h1').style.fontSize='10px';document.querySelector('main').append(document.createElement('button'))";
      res.end(
        `<!doctype html><html lang="en"><title>Dynamic</title><main><h1>Page</h1><p>${'word '.repeat(30)}</p></main><script>setTimeout(()=>{${script}},${req.url === '/late' ? 450 : 10})</script></html>`,
      );
      return;
    }
    if (req.url === '/scheme') {
      res.end(
        '<!doctype html><html lang="en"><title>Scheme</title><style>p{color:#000;background:#fff}@media (prefers-color-scheme: dark){p{color:#777;background:#888}}</style><main><h1>Scheme</h1><p>Readable text for the contrast check.</p></main></html>',
      );
      return;
    }
    if (req.url === '/token') {
      const signedIn =
        req.headers['x-preview'] === 'second' &&
        req.headers.authorization === 'Bearer private-fixture:1';
      res.statusCode = signedIn ? 200 : 401;
      res.end(
        '<!doctype html><html lang="en"><title>Token</title><main><h1>Signed in</h1></main></html>',
      );
      return;
    }
    if (req.url === '/denied' || (req.url === '/partial' && ++attempts === 2)) res.statusCode = 403;
    if (req.url === '/hidden-copy') {
      res.end(
        '<!doctype html><html lang="en"><title>Label</title><main><h1 style="font-size:12px">Title</h1><p style="font:16px/16px sans-serif">Short<br>label<span hidden>' +
          'word '.repeat(30) +
          '</span></p></main></html>',
      );
      return;
    }
    if (req.url === '/single' || req.url === '/many') {
      const rows = '<ul><li>A</li><li style="margin:18px 0 0 12px">B</li><li>C</li><li>D</li></ul>';
      res.end(
        `<!doctype html><html lang="en"><title>Reading</title><main><h1>Text</h1><p style="font:16px/17px sans-serif;padding:18px;height:60px;white-space:nowrap">${'word '.repeat(9)}<strong>${'word '.repeat(10)}</strong></p>${req.url === '/many' ? '<p style="font:16px/17px sans-serif;width:240px">' + 'text '.repeat(24) + '</p>' + rows.repeat(13) : ''}</main></html>`,
      );
      return;
    }
    const bad = req.url === '/bad';
    res.end(
      `<!doctype html><html lang="en"><title>Page review</title><style>${bad ? 'body{min-height:6000px}' : ''}h1{font-size:16px}p{font:18px/19px sans-serif}li{height:20px;margin-bottom:8px}li:nth-child(2){margin-left:14px;margin-bottom:24px}</style><main><h1>Review</h1><p>${'Reading text '.repeat(18)}</p><ul><li>One</li><li>Two</li><li>Three</li><li>Four</li></ul>${bad ? '<button></button><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="><input value="private-fixture">' : ''}</main></html>`,
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const setup = (t) => {
    const cwd = mkdtempSync(path.join(tmpdir(), 'page-audit-'));
    t.after(() => deleteFolder(cwd));
    const invoke = async (route, flags, code, env = {}) => {
      const response = await promisify(execFile)(
        process.execPath,
        [cli, 'audit', origin + route, '--out', 'review', '--json', ...flags],
        { cwd, timeout: 45000, env: { ...process.env, ...env } },
      ).catch((e) => e);
      assert.equal(response.code ?? 0, code, response.stderr);
      assert.doesNotMatch(response.stdout + response.stderr, /private-fixture|data:image|base64/);
      return JSON.parse(response.stdout);
    };
    return { cwd, invoke, t };
  };
  // Without arguments every part runs. A check of a published version names the parts it supports.
  const current = !process.argv[2] || process.argv[3] === 'patch';
  const parts = [];
  const part = (tag, check) => {
    if (process.argv[2] && tag !== 'core' && !process.argv.includes(tag)) return;
    parts.push(t.test(tag, (t) => check(setup(t))));
  };
  part('rendered-copy', async ({ invoke }) => {
    const short = await invoke('/hidden-copy', ['--viewports', 'mobile'], 0);
    assert.deepEqual(short.checks[0].design, []);
  });
  if (current)
    part('unresponsive', async ({ cwd, invoke }) => {
      // A script that never yields ends the audit with an error in place of holding it for good.
      const busy = await invoke('/busy', ['--viewports', 'desktop'], 2);
      assert.match(busy.error, /Check that the page responds/);
      assert.deepEqual(readdirSync(path.join(cwd, 'review')), []);
    });
  part('exclusive', async ({ cwd, invoke }) => {
    const started = once(server, 'held', { signal: AbortSignal.timeout(15000) });
    const first = invoke('/hold', ['--viewports', 'desktop'], 0);
    const [held] = await started;
    let second;
    try {
      second = await invoke('/bad', ['--viewports', 'desktop'], 2);
    } finally {
      held.end('<html lang="en"><title>Test</title><main><h1>Original</h1></main></html>');
      await first;
    }
    assert.match(second.error, /another audit/i);
    const saved = JSON.parse(readFileSync(path.join(cwd, 'review/audit.json')));
    assert.equal(saved.checks[0].accessibility.violations.length, 0);
    assert.deepEqual(readdirSync(path.join(cwd, 'review')).sort(), [
      'audit.html',
      'audit.json',
      'images',
    ]);
    const html = saved.reportHtmlPath;
    const original = readFileSync(saved.checks[0].screenshotPath);
    renameSync(html, html + '.previous');
    mkdirSync(html);
    await invoke('/bad', ['--viewports', 'desktop'], 2);
    assert.ok(original.equals(readFileSync(saved.checks[0].screenshotPath)));
    assert.deepEqual(readdirSync(html), []);
    rmSync(html, { recursive: true });
    renameSync(html + '.previous', html);
    const help = await promisify(execFile)(process.execPath, [cli, 'audit', '--help'], { cwd });
    assert.match(help.stdout, /--fail-on none\|accessibility/);
  });
  part('failed-save', async ({ cwd, invoke }) => {
    const stopMoves = (pattern) => ({
      NODE_OPTIONS: '--import=' + new URL('stop-moves.mjs', import.meta.url),
      STOP_MOVES: pattern,
    });
    const review = path.join(cwd, 'review');
    const contents = (folder, names) =>
      names.sort().map((name) => readFileSync(path.join(folder, name), 'base64'));
    const saved = ['audit.json', 'audit.html', 'images/audit-1.png', 'images/audit-index.json'];
    const run = (env) => invoke('/bad', ['--viewports', 'desktop'], 2, env);
    await invoke('/', ['--viewports', 'desktop'], 0);
    const earlier = contents(review, saved);
    const failed = await run(stopMoves('in-progress.audit\\.json$'));
    assert.match(failed.error, /write access to the output directory/);
    assert.deepEqual(contents(review, saved), earlier);
    assert.deepEqual(readdirSync(review).sort(), ['audit.html', 'audit.json', 'images']);
    // If the earlier files cannot go back either, their only copy has to stay.
    const stuck = await run(stopMoves('in-progress.(audit\\.json|old-.+)$'));
    const work = path.join(review, '.audit-in-progress');
    assert.ok(stuck.error.includes(work), stuck.error);
    const kept = readdirSync(work).filter((name) => name.startsWith('old-'));
    assert.deepEqual(contents(work, kept).sort(), earlier.sort());
    // The next audit does not touch them and says what they are.
    assert.match((await run()).error, /"old-" are earlier results/);
    assert.deepEqual(contents(work, kept).sort(), earlier);
  });
  part('ready', async ({ invoke }) => {
    const { PNG } = createRequire(realpathSync(cli))('pngjs');
    const lateImage = await invoke('/lazy', ['--viewports', 'mobile'], 0);
    const png = PNG.sync.read(readFileSync(lateImage.checks[0].screenshotPath));
    const start = (6020 * png.width + 20) * 4;
    assert.deepEqual([...png.data.subarray(start, start + 4)], [255, 0, 0, 255]);
    assert.equal(lateImage.checks[0].warning, undefined);
    const broken = await invoke('/broken', ['--viewports', 'mobile'], 0);
    assert.match(broken.checks[0].warning, /image/i);
    assert.match(readFileSync(broken.reportHtmlPath, 'utf8'), /image could not/i);
  });
  part('hash-route', async ({ invoke }) => {
    const moved = await invoke('/app#/workspace', ['--viewports', 'mobile'], 0);
    assert.match(moved.checks[0].warning, /hash route/);
    assert.match(moved.checks[0].warning, /image/i);
    const html = readFileSync(moved.reportHtmlPath, 'utf8');
    assert.match(html, /hash route/);
    assert.doesNotMatch(html, /private-fixture/);
  });
  part('core', async ({ cwd, invoke, t }) => {
    const bad = await invoke('/bad', ['--fail-on', 'accessibility'], 1);
    assert.equal(bad.checks.length, 2);
    for (const check of bad.checks) {
      assert.ok(existsSync(check.screenshotPath));
      const ids = check.accessibility.violations.map((x) => x.id);
      for (const rule of ['button-name', 'label', 'image-alt']) assert.ok(ids.includes(rule), rule);
      assert.ok(Array.isArray(check.accessibility.incomplete));
      assert.ok(check.accessibility.passed > 0);
      for (const id of ['heading-scale', 'line-spacing', 'alignment', 'spacing'])
        assert.ok(
          check.design.some((x) => x.id === id),
          id,
        );
    }
    assert.deepEqual(JSON.parse(readFileSync(path.join(cwd, 'review/audit.json'))), bad);
    const { chromium } = createRequire(realpathSync(cli))('playwright');
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 375, height: 812 } });
    await page.goto(pathToFileURL(bad.reportHtmlPath).href);
    assert.equal(await page.locator('img').count(), 2);
    assert.ok(
      await page
        .locator('img')
        .first()
        .evaluate((el) => el.naturalWidth > 0),
    );
    assert.ok((await page.getByRole('checkbox').count()) >= 4);
    assert.ok(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
    );
    if (current) {
      const img = page.locator('img').first();
      for (const width of [320, 375, 390]) {
        await page.setViewportSize({ width, height: 812 });
        const metrics = await img.evaluate((el) => ({
          width: el.width,
          source: el.naturalHeight,
          overflow: el.ownerDocument.documentElement.scrollWidth > globalThis.innerWidth,
        }));
        assert.ok(metrics.source >= 6000);
        assert.ok(metrics.width >= width * 0.72, JSON.stringify(metrics));
        assert.equal(metrics.overflow, false);
      }
      const region = page.getByRole('region', { name: /desktop/ }).first();
      await region.focus();
      await page.keyboard.press('PageDown');
      await page.waitForFunction(() => globalThis.document.activeElement.scrollTop > 0, undefined, {
        timeout: 3000,
      });
      const summary = page.locator('summary').first();
      await summary.focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');
      const link = page.getByRole('link').first();
      assert.ok(await link.evaluate((el) => el === el.ownerDocument.activeElement));
      assert.equal(
        await link.getAttribute('href'),
        bad.checks[0].accessibility.violations[0].helpUrl,
      );
      assert.ok(await page.locator('details[open]').count());
      await page.getByRole('checkbox').first().focus();
      await page.keyboard.press('Space');
      assert.ok(await page.getByRole('checkbox').first().isChecked());
    }
    const images = path.dirname(bad.checks[0].screenshotPath);
    const userFile = path.join(images, 'audit-99.png');
    writeFileSync(userFile, 'keep');
    if (current) {
      const files = [
        bad.reportHtmlPath,
        bad.reportJsonPath,
        ...bad.checks.map((c) => c.screenshotPath),
      ];
      const before = files.map((f) => readFileSync(f));
      await invoke('/partial', [], 2);
      for (const [i, file] of files.entries())
        assert.ok(before[i].equals(readFileSync(file)), file);
      assert.deepEqual(readdirSync(path.dirname(images)).sort(), [
        'audit.html',
        'audit.json',
        'images',
      ]);
    }
    const clean = await invoke(
      '/',
      ['--viewports', 'tablet:800x800', '--fail-on', 'accessibility'],
      0,
    );
    if (current) {
      assert.equal(existsSync(bad.checks[1].screenshotPath), false);
      assert.equal(readFileSync(userFile, 'utf8'), 'keep');
    }
    assert.ok(clean.checks[0].design.length > 0);
    assert.equal(clean.checks[0].accessibility.violations.length, 0);
    await invoke('/bad', ['--viewports', 'mobile'], 0);
    await invoke('/denied', [], 2);
    await invoke('/', ['--fail-on', 'wrong'], 2);
  });
  part('patch', async ({ invoke }) => {
    const single = await invoke('/single', ['--viewports', 'desktop'], 0);
    assert.deepEqual(single.checks[0].design, []);
    const many = await invoke('/many', ['--viewports', 'desktop'], 0);
    assert.equal(many.checks[0].design.length, 20);
    assert.equal(many.checks[0].design[0].id, 'line-spacing');
    const desktop = ['--viewports', 'desktop'];
    const late = await invoke('/late', [...desktop, '--fail-on', 'accessibility'], 1);
    assert.ok(late.checks[0].accessibility.violations.some((rule) => rule.id === 'button-name'));
    assert.ok(late.checks[0].design.some((d) => d.id === 'heading-scale'));
    const pending = await invoke('/pending', desktop, 0);
    assert.match(pending.checks[0].warning, /settle/);
    assert.match(readFileSync(pending.reportHtmlPath, 'utf8'), /settle/);
    for (const [url, flags, hint] of [
      ['/move', desktop, /destination/i],
      ['/denied', desktop, /HTTP/i],
      ['/', ['--viewports', 'private-fixture'], /viewport/i],
      ['/', ['--fail-on', 'private-fixture'], /options/i],
      ['/', ['--storage-state', 'private-fixture'], /state/i],
    ])
      assert.match((await invoke(url, flags, 2)).error, hint);
  });
  part('state-file', async ({ cwd, invoke }) => {
    // A damaged sign-in state stops the audit before a browser starts and says what is wrong.
    // No browser is installed here, so a check that came later would report that instead.
    const noBrowser = { PLAYWRIGHT_BROWSERS_PATH: path.join(cwd, 'no-browsers') };
    assert.match((await invoke('/', [], 2, noBrowser)).error, /playwright.* install/i);
    for (const [content, problem] of [
      ['', /is empty/],
      ['{"cookies":[{"name":"sid","value":"private-fixture"', /not valid JSON/],
      ['{"cookies":"private-fixture"}', /"cookies" and "origins"/],
    ]) {
      writeFileSync(path.join(cwd, 'private-fixture.json'), content);
      const flags = ['--storage-state', 'private-fixture.json'];
      const failed = await invoke('/', flags, 2, noBrowser);
      assert.equal(failed.exitCode, 2);
      assert.match(failed.error, problem);
      assert.match(failed.error, /Save the signed-in state again/);
    }
  });
  part('expired-cookie', async ({ cwd, invoke }) => {
    // An expired cookie for the audited site is reported on every viewport and changes no exit code.
    const cookie = { name: 'sid', value: 'private-fixture', domain: '127.0.0.1', path: '/' };
    const save = (cookies) =>
      writeFileSync(path.join(cwd, 'cookies.json'), JSON.stringify({ cookies, origins: [] }));
    save([
      { ...cookie, expires: 1 },
      { ...cookie, domain: '.other.test', expires: 1 },
    ]);
    const stale = await invoke(
      '/',
      ['--viewports', 'desktop', '--storage-state', 'cookies.json'],
      0,
    );
    assert.match(
      stale.checks[0].warning,
      /^Storage state has 1 expired cookie for the target site\./,
    );
    assert.match(readFileSync(stale.reportHtmlPath, 'utf8'), /1 expired cookie/);
    save([{ ...cookie, expires: -1 }]);
    const session = await invoke(
      '/',
      ['--viewports', 'desktop', '--storage-state', 'cookies.json'],
      0,
    );
    assert.doesNotMatch(session.checks[0].warning ?? '', /expired/);
  });
  part('other-address', async ({ cwd, invoke }) => {
    // A token in localStorage does not work at another port, and the audit names no part of it.
    const localStorage = [{ name: 'access_token', value: 'private-fixture' }];
    const origins = [{ origin: 'http://localhost:3000', localStorage }];
    writeFileSync(path.join(cwd, 'token.json'), JSON.stringify({ cookies: [], origins }));
    const flags = ['--viewports', 'desktop', '--storage-state', 'token.json'];
    const audit = await invoke('/', flags, 0);
    assert.match(
      audit.checks[0].warning,
      /^Storage state has a sign-in token in localStorage for /,
    );
    const html = readFileSync(audit.reportHtmlPath, 'utf8');
    assert.match(html, /a sign-in token in localStorage for another port/);
    assert.doesNotMatch(html + JSON.stringify(audit), /private-fixture|access_token/);
  });
  part('color-scheme', async ({ cwd, invoke }) => {
    const desktop = ['--viewports', 'desktop'];
    const strict = [...desktop, '--fail-on', 'accessibility'];
    const contrast = (report) =>
      report.checks[0].accessibility.violations.some((rule) => rule.id === 'color-contrast');
    const light = await invoke('/scheme', strict, 0);
    assert.equal(contrast(light), false);
    assert.equal('colorScheme' in light, false);
    const dark = await invoke('/scheme', [...strict, '--color-scheme', 'dark'], 1);
    assert.equal(contrast(dark), true);
    assert.equal(dark.colorScheme, 'dark');
    assert.match(
      (await invoke('/scheme', [...desktop, '--color-scheme', 'sepia'], 2)).error,
      /color-scheme/,
    );
    const config = path.join(cwd, 'ui-review-kit.config.json');
    try {
      // The audit reads this one key and leaves the rest of the file unchecked.
      writeFileSync(config, JSON.stringify({ colorScheme: 'dark', storageState: 'missing.json' }));
      assert.equal(contrast(await invoke('/scheme', strict, 1)), true);
      assert.equal(
        contrast(await invoke('/scheme', [...strict, '--color-scheme', 'light'], 0)),
        false,
      );
      writeFileSync(config, JSON.stringify({ colorScheme: 'sepia' }));
      assert.match((await invoke('/scheme', desktop, 2)).error, /colorScheme/);
    } finally {
      rmSync(config, { force: true });
    }
  });
  part('header', async ({ invoke }) => {
    // Headers reach the page on every viewport. Their values stay out of every output.
    const token = ['--header', 'Authorization: Bearer private-fixture:1'];
    const preview = ['--header', 'X-Preview:first', '--header', 'X-Preview:second'];
    assert.match((await invoke('/token', [], 2)).error, /HTTP/);
    const signedIn = await invoke('/token', [...token, ...preview], 0);
    assert.equal(signedIn.checks.length, 2);
    for (const file of [signedIn.reportHtmlPath, signedIn.reportJsonPath])
      assert.doesNotMatch(readFileSync(file, 'utf8'), /private-fixture|X-Preview|Authorization/);
    for (const value of [
      'private-fixture',
      ':private-fixture',
      'Bad Name:private-fixture',
      'X-Test:private-fixture\nX-Other:1',
      'X-Test:private-fixture\u0001',
    ])
      assert.match((await invoke('/token', ['--header', value], 2)).error, /--header "Name:Value"/);
  });
  await Promise.all(parts);
});

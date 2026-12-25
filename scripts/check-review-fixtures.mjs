import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { realpathSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import path from 'node:path';
import assert from 'node:assert/strict';

export async function checkAgentRecheck(client, tempDir) {
  let fixed = false;
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(
      '<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0}main{background:navy;color:white;width:' +
        (fixed ? '100%;background:green' : '500px') +
        '}</style><main>Pricing</main>',
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = 'http://127.0.0.1:' + server.address().port;
    async function inspect(folder) {
      const out = path.join(realpathSync(tempDir), folder);
      const result = await client.callTool({
        name: 'inspect_url',
        arguments: { url, routes: ['/pricing'], viewports: ['mobile'], out },
      });
      assert.ok(!result.isError);
      const text = result.content[0].text;
      assert.doesNotMatch(text, /iVBORw0KGgo/);
      const review = JSON.parse(text);
      assert.equal(review.out, out);
      const [{ route, viewport, screenshotPath, layout }] = review.checks;
      assert.equal(route, '/pricing');
      assert.equal(viewport, 'mobile');
      assert.equal(path.dirname(screenshotPath), path.join(out, 'images'));
      const image = await client.callTool({
        name: 'get_visual_diff',
        arguments: { out: review.out, route, viewport, kind: 'inspect' },
      });
      assert.equal(image.content[0].type, 'image');
      assert.equal(image.content[0].mimeType, 'image/png');
      const png = readFileSync(screenshotPath);
      assert.deepEqual(Buffer.from(image.content[0].data, 'base64'), png);
      return {
        exitCode: review.exitCode,
        overflow: layout.horizontalOverflow,
        screenshotPath,
        png,
      };
    }
    const before = await inspect('before-fix');
    assert.equal(before.exitCode, 1);
    assert.equal(before.overflow.scrollWidth, 500);
    assert.equal(before.overflow.innerWidth, 375);
    fixed = true;
    const after = await inspect('after-fix');
    assert.equal(after.exitCode, 0);
    assert.equal(after.overflow, null);
    assert.ok(!before.png.equals(after.png));
    assert.deepEqual(readFileSync(before.screenshotPath), before.png);
  } finally {
    server.close();
  }
}

export async function checkRoleViews(client, cli, tempDir) {
  tempDir = realpathSync(tempDir);
  const { PNG } = createRequire(realpathSync(cli))('pngjs');
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><body><script>
      const role=localStorage.getItem('test-view');
      document.body.style.background=role==='fixture-admin'?'#ff0000':role==='fixture-member'?'#00ff00':'#0000ff';
    </script></body>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = 'http://127.0.0.1:' + server.address().port;
    for (const [role, rgb] of [
      ['admin', [255, 0, 0]],
      ['member', [0, 255, 0]],
      ['guest', [0, 0, 255]],
    ]) {
      const signedIn = role !== 'guest';
      const storageState = path.join(tempDir, role + '.json');
      if (signedIn)
        writeFileSync(
          storageState,
          JSON.stringify({
            cookies: [],
            origins: [
              { origin: url, localStorage: [{ name: 'test-view', value: 'fixture-' + role }] },
            ],
          }),
        );
      const cliOut = path.join(tempDir, role + '-cli');
      const out = path.join(tempDir, role + '-mcp');
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [
          cli,
          'inspect',
          url,
          '--routes',
          '/',
          '--viewports',
          'mobile',
          '--json',
          '--out',
          cliOut,
          ...(signedIn ? ['--storage-state', storageState] : []),
        ],
        { cwd: tempDir, timeout: 45000 },
      );
      const result = await client.callTool({
        name: 'inspect_url',
        arguments: {
          url,
          routes: ['/'],
          viewports: ['mobile'],
          out,
          ...(signedIn ? { storageState } : {}),
        },
      });
      assert.ok(!result.isError);
      for (const [text, dir] of [
        [stdout, cliOut],
        [result.content[0].text, out],
      ]) {
        assert.doesNotMatch(text, /fixture-(admin|member)|data:image\/png;base64/);
        const review = JSON.parse(text);
        assert.equal(review.exitCode, 0);
        const file = review.checks[0].screenshotPath;
        assert.equal(path.resolve(file), path.resolve(dir, 'images', path.basename(file)));
        assert.deepEqual([...PNG.sync.read(readFileSync(file)).data.subarray(0, 3)], rgb);
      }
    }
  } finally {
    server.close();
  }
}

export async function checkGitReview(mcpClient, tempDir, { savedState = true } = {}) {
  const gitRepoDir = path.join(tempDir, 'mcp-git-repo');
  const gitEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'E2E User',
    GIT_AUTHOR_EMAIL: 'e2e@example.com',
    GIT_COMMITTER_NAME: 'E2E User',
    GIT_COMMITTER_EMAIL: 'e2e@example.com',
  };
  const gitExec = (args, cwd = gitRepoDir) => {
    const r = spawnSync('git', args, { cwd, env: gitEnv, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
    return r.stdout.trim();
  };
  spawnSync('git', ['init', '-b', 'main', gitRepoDir], { env: gitEnv, encoding: 'utf8' });
  writeFileSync(
    path.join(gitRepoDir, 'server.mjs'),
    [
      "import { readFileSync } from 'node:fs';",
      "import { createServer } from 'node:http';",
      "import path from 'node:path';",
      'const port = Number(process.argv[2] || process.env.PORT);',
      'const server = createServer((_req, res) => {',
      "  const html = readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');",
      "  res.writeHead(200, { 'content-type': 'text/html' });",
      '  res.end(html);',
      '});',
      "server.listen(port, '127.0.0.1', () => { console.log('NOISY SERVER STDOUT ON PORT ' + port); });",
    ].join('\n'),
    'utf8',
  );
  writeFileSync(
    path.join(gitRepoDir, 'index.html'),
    '<!doctype html><html><body style="background:#ffffff;color:#111;padding:40px"><h1>Base Commit</h1></body></html>',
    'utf8',
  );
  gitExec(['add', '.']);
  gitExec(['commit', '-m', 'base commit']);
  writeFileSync(
    path.join(gitRepoDir, 'index.html'),
    '<!doctype html><html><body style="background:#111827;color:#f8fafc;padding:40px"><h1>Modified Working Tree</h1></body></html>',
    'utf8',
  );

  const mcpGitRefOut = path.join(tempDir, 'mcp-git-ref-out');
  const timedOut = await mcpClient.callTool({
    name: 'compare_git_ref',
    arguments: {
      baseRef: 'main',
      serveCmd: `"${process.execPath}" -e "setInterval(() => {}, 1000)"`,
      readyTimeout: 500,
      out: mcpGitRefOut,
      cwd: gitRepoDir,
    },
  });
  assert.equal(timedOut.isError, true);
  const failure = JSON.parse(timedOut.content[0].text);
  assert.equal(failure.code, 'SERVER_START_FAILED');
  assert.match(failure.hint, /readyTimeout|--ready-timeout/);
  assert.equal(gitExec(['worktree', 'list', '--porcelain']).match(/^worktree /gm)?.length, 1);

  // The comparison starts both builds on free ports, where a token of the usual port is missing.
  const localStorage = [{ name: 'access_token', value: 'private-fixture' }];
  const origins = [{ origin: 'http://localhost:3000', localStorage }];
  writeFileSync(path.join(tempDir, 'token.json'), JSON.stringify({ cookies: [], origins }));

  const mcpGitRefRes = await mcpClient.callTool({
    name: 'compare_git_ref',
    arguments: {
      baseRef: 'main',
      serveCmd: `"${process.execPath}" server.mjs {port}`,
      viewports: ['desktop'],
      storageState: path.join(tempDir, 'token.json'),
      out: mcpGitRefOut,
      cwd: gitRepoDir,
    },
  });
  assert.ok(!mcpGitRefRes.isError, `MCP compare_git_ref failed: ${JSON.stringify(mcpGitRefRes)}`);
  const mcpGitRefRaw = mcpGitRefRes.content[0].text;
  assert.ok(!mcpGitRefRaw.includes('data:image/png;base64'));
  const mcpGitRefJson = JSON.parse(mcpGitRefRaw);
  assert.ok(mcpGitRefJson.nextSteps.length);
  assert.ok(path.isAbsolute(mcpGitRefJson.out));
  assert.equal(mcpGitRefJson.exitCode, mcpGitRefJson.ok ? 0 : 1);
  assert.equal(mcpGitRefJson.baseRef, 'main');
  assert.ok(mcpGitRefJson.summary.visualChanges > 0);
  assert.ok(!mcpGitRefRaw.includes('private-fixture'));
  if (savedState)
    assert.match(
      mcpGitRefJson.checks[0].captureWarnings[0],
      /token in localStorage for another port/,
    );
  assert.ok(existsSync(mcpGitRefJson.reportHtmlPath));
  assert.ok(existsSync(mcpGitRefJson.reportJsonPath));

  const gitRefDiffImg = await mcpClient.callTool({
    name: 'get_visual_diff',
    arguments: {
      route: '/',
      viewport: 'desktop',
      kind: 'diff',
      out: mcpGitRefOut,
    },
  });
  assert.ok(!gitRefDiffImg.isError);
  assert.equal(gitRefDiffImg.content[0].type, 'image');

  const remainingWorktrees = gitExec(['worktree', 'list', '--porcelain'])
    .split('\n')
    .filter((line) => line.startsWith('worktree '));
  assert.equal(
    remainingWorktrees.length,
    1,
    `Expected 1 remaining git worktree after compare_git_ref, found ${remainingWorktrees.length}`,
  );

  return gitRepoDir;
}

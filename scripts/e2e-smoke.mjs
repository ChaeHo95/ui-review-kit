import { checkAgentRecheck, checkRoleViews, checkGitReview } from './check-review-fixtures.mjs';
import { deleteFolder } from './delete-folder.mjs';
import { createServer as createHttpServer } from 'node:http';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  writeFileSync,
  mkdirSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const demoAppDir = path.join(repoRoot, 'examples/demo-app');
const viteBinPath = path.join(demoAppDir, 'node_modules/vite/bin/vite.js');
const cliBinPath = path.join(repoRoot, 'packages/cli/dist/index.js');
const viewerTemplatePath = path.join(repoRoot, 'packages/cli/dist/viewer-template.html');

assert.ok(existsSync(cliBinPath), `Built CLI not found at ${cliBinPath}. Run "pnpm run build".`);
assert.ok(
  existsSync(viewerTemplatePath),
  `Bundled viewer template not found at ${viewerTemplatePath}. Run "pnpm run build".`,
);
assert.ok(existsSync(viteBinPath), `Vite binary not found at ${viteBinPath}.`);

assert.equal(
  readFileSync(path.join(repoRoot, 'packages/cli/dist/skills/ui-review-kit/SKILL.md'), 'utf8'),
  readFileSync(path.join(repoRoot, 'SKILL.md'), 'utf8'),
  'The packaged guide must match the repository guide.',
);

assert.equal(
  readFileSync(
    path.join(repoRoot, 'packages/cli/dist/skills/ui-review-kit/scripts/design-evidence.mjs'),
    'utf8',
  ),
  readFileSync(path.join(repoRoot, 'scripts/design-evidence.mjs'), 'utf8'),
  'The packaged design evidence script must match its source.',
);

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Failed to allocate a free TCP port.')));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

async function waitForServer(url, child, getLogs, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      // The log line proves that this server owns the port. Another process could answer the fetch.
      if (/Local/.test(getLogs()) && (await fetch(url)).ok) return;
    } catch {
      // Server not ready yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`The server at ${url} did not start\nLogs:\n${getLogs()}`);
}

async function startDemoServer(variant) {
  for (let attempt = 1; ; attempt += 1) {
    const port = await getFreePort();
    const url = `http://127.0.0.1:${port}`;
    const logs = [];
    const child = spawn(
      process.execPath,
      [viteBinPath, '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--bypass-lock'],
      {
        cwd: demoAppDir,
        env: { ...process.env, VITE_DEMO_VARIANT: variant },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    demoServers.push(child);
    child.stdout.on('data', (chunk) => logs.push(String(chunk)));
    child.stderr.on('data', (chunk) => logs.push(String(chunk)));
    try {
      await waitForServer(`${url}/`, child, () => logs.join(''));
      return url;
    } catch (error) {
      child.kill('SIGTERM');
      // A script that runs in parallel can take the free port before Vite binds it.
      if (attempt === 3 || !/already in use/.test(error.message)) throw error;
    }
  }
}

const demoServers = [];
// Holds its port for the whole run and drops every connection.
const droppingServer = createServer((socket) => socket.destroy());
await new Promise((resolve) => droppingServer.listen(0, '127.0.0.1', resolve));
droppingServer.unref();
const unreachableUrl = `http://127.0.0.1:${droppingServer.address().port}`;

const tempDir = mkdtempSync(path.join(tmpdir(), 'ui-review-kit-e2e-'));

// A synchronous call would stop the parts that run at the same time.
function runCli(args, { cwd = repoRoot, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliBinPath, ...args], {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const output = { stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr'])
      child[name].setEncoding('utf8').on('data', (chunk) => (output[name] += chunk));
    child.once('error', reject);
    child.once('close', (status) => resolve({ status, ...output }));
  });
}

// Each part writes to its own folders and mostly waits for pages, so a few can run at once.
const concurrency = availableParallelism() >= 8 ? 5 : 2;

test('runs the built CLI and its MCP server on the demo app', { concurrency }, async (t) => {
  t.after(async () => {
    for (const server of demoServers) server.kill('SIGTERM');
    await deleteFolder(tempDir);
  });
  const [baseUrl, headUrl] = await Promise.all([startDemoServer('base'), startDemoServer('head')]);

  const parts = [];
  const part = (tag, check) => parts.push(t.test(tag, check));

  part('MCP tools', async () => {
    const { Client } = await import(
      pathToFileURL(
        path.join(
          repoRoot,
          'packages/cli/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js',
        ),
      ).href
    );
    const { StdioClientTransport } = await import(
      pathToFileURL(
        path.join(
          repoRoot,
          'packages/cli/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js',
        ),
      ).href
    );

    const mcpStderr = [];
    const mcpTransportErrors = [];
    const mcpTransport = new StdioClientTransport({
      command: process.execPath,
      args: [cliBinPath, 'mcp'],
      cwd: repoRoot,
      stderr: 'pipe',
    });
    mcpTransport.stderr?.on('data', (chunk) => mcpStderr.push(String(chunk)));
    mcpTransport.onerror = (err) => mcpTransportErrors.push(err);

    const mcpClient = new Client({ name: 'e2e-smoke-client', version: '1.0.0' });
    await mcpClient.connect(mcpTransport);
    // Every JSON result of this client must carry the same object in both forms.
    const callTool = mcpClient.callTool.bind(mcpClient);
    mcpClient.callTool = async (...args) => {
      const result = await callTool(...args);
      if (!result.isError && args[0].name !== 'get_visual_diff')
        assert.deepEqual(
          result.structuredContent,
          JSON.parse(result.content[0].text),
          args[0].name,
        );
      return result;
    };
    try {
      const listed = await mcpClient.listTools();
      const listedNames = listed.tools.map((tool) => tool.name);
      assert.deepEqual(listedNames, [
        'inspect_url',
        'compare_urls',
        'compare_git_ref',
        'get_visual_diff',
        'audit_url',
        'run_scenario',
        'compare_history',
      ]);
      // Only the image tool has no output schema.
      assert.deepEqual(
        listed.tools.filter((tool) => !tool.outputSchema).map((tool) => tool.name),
        ['get_visual_diff'],
      );

      const mcpInspectOut = path.join(tempDir, 'mcp-inspect');
      const mcpInspectRes = await mcpClient.callTool({
        name: 'inspect_url',
        arguments: {
          url: baseUrl,
          routes: ['/'],
          viewports: ['desktop'],
          out: mcpInspectOut,
        },
      });
      assert.ok(!mcpInspectRes.isError, `MCP inspect_url failed: ${JSON.stringify(mcpInspectRes)}`);
      const mcpInspectRaw = mcpInspectRes.content[0].text;
      assert.ok(!mcpInspectRaw.includes('data:image/png;base64'));
      const mcpInspectJson = JSON.parse(mcpInspectRaw);
      assert.ok(mcpInspectJson.nextSteps.length);
      assert.ok(path.isAbsolute(mcpInspectJson.out));
      assert.equal(mcpInspectJson.exitCode, mcpInspectJson.ok ? 0 : 1);
      assert.equal(mcpInspectJson.ok, true);
      assert.equal(mcpInspectJson.status, 'pass');
      assert.equal(mcpInspectJson.checks.length, 1);
      assert.ok(existsSync(mcpInspectJson.checks[0].screenshotPath));

      const mcpCompareOut = path.join(tempDir, 'mcp-compare');
      const prior = await mcpClient.callTool({
        name: 'compare_urls',
        arguments: {
          baseUrl,
          headUrl,
          routes: ['/pricing!', '/pricing'],
          viewports: ['mobile'],
          out: mcpCompareOut,
        },
      });
      assert.ok(!prior.isError);
      const mcpCompareRes = await mcpClient.callTool({
        name: 'compare_urls',
        arguments: {
          baseUrl,
          headUrl,
          routes: ['/pricing'],
          viewports: ['mobile'],
          out: mcpCompareOut,
        },
      });
      assert.ok(
        !mcpCompareRes.isError,
        `MCP compare_urls failed: ${JSON.stringify(mcpCompareRes)}`,
      );
      const mcpCompareRaw = mcpCompareRes.content[0].text;
      assert.ok(!mcpCompareRaw.includes('data:image/png;base64'));
      const mcpCompareJson = JSON.parse(mcpCompareRaw);
      assert.ok(mcpCompareJson.nextSteps.length);
      assert.ok(path.isAbsolute(mcpCompareJson.out));
      assert.equal(mcpCompareJson.exitCode, mcpCompareJson.ok ? 0 : 1);
      assert.equal(mcpCompareJson.ok, false);
      assert.equal(mcpCompareJson.status, 'fail');
      assert.ok(existsSync(mcpCompareJson.reportHtmlPath));
      assert.ok(existsSync(mcpCompareJson.reportJsonPath));

      const mcpDiffImgRes = await mcpClient.callTool({
        name: 'get_visual_diff',
        arguments: {
          route: '/pricing',
          viewport: 'mobile',
          kind: 'diff',
          out: mcpCompareJson.out,
        },
      });
      assert.ok(
        !mcpDiffImgRes.isError,
        `MCP get_visual_diff failed: ${JSON.stringify(mcpDiffImgRes)}`,
      );
      assert.equal(mcpDiffImgRes.content[0].type, 'image');
      assert.equal(mcpDiffImgRes.content[0].mimeType, 'image/png');
      const decodedPng = Buffer.from(mcpDiffImgRes.content[0].data, 'base64');
      assert.deepEqual(decodedPng.subarray(0, 4), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      const imgMeta = JSON.parse(mcpDiffImgRes.content[1].text);
      assert.equal(imgMeta.path, realpathSync(mcpCompareJson.checks[0].visual.images.diff));
      assert.deepEqual(decodedPng, readFileSync(imgMeta.path));
      assert.equal(imgMeta.route, '/pricing');
      assert.equal(imgMeta.viewport, 'mobile');
      assert.equal(imgMeta.kind, 'diff');
      assert.ok(imgMeta.width > 0 && imgMeta.height > 0);

      // A valid noisy PNG fits on disk but its encoded frame exceeds the SDK default.
      const { PNG } = createRequire(cliBinPath)('pngjs');
      const largeOut = path.join(tempDir, 'large-image');
      mkdirSync(path.join(largeOut, 'images'), { recursive: true });
      const noisy = new PNG({ width: 2048, height: 1024 });
      let seed = 7;
      for (let i = 0; i < noisy.data.length; i++) {
        seed = (seed * 16807) % 2147483647;
        noisy.data[i] = seed % 256;
      }
      const largePng = PNG.sync.write(noisy);
      assert.ok(4 * Math.ceil(largePng.length / 3) > 10 * 1024 * 1024);
      writeFileSync(path.join(largeOut, 'images/root-mobile-head.png'), largePng);
      const oversized = await mcpClient.callTool({
        name: 'get_visual_diff',
        arguments: { out: largeOut, route: '/', viewport: 'mobile', kind: 'head' },
      });
      assert.equal(oversized.isError, true);
      assert.equal(oversized.content.length, 1);
      const failure = JSON.parse(oversized.content[0].text);
      assert.equal(failure.code, 'RUNTIME_ERROR');
      assert.match(failure.hint, /region/);
      assert.equal((await mcpClient.listTools()).tools.length, 7);

      // The same connection serves an image that fits after the oversized one.
      const smallPng = PNG.sync.write(new PNG({ width: 8, height: 8 }));
      writeFileSync(path.join(largeOut, 'images/small-mobile-head.png'), smallPng);
      const headImage = (client, route) =>
        client.callTool({
          name: 'get_visual_diff',
          arguments: { out: largeOut, route, viewport: 'mobile', kind: 'head' },
        });
      const retried = await headImage(mcpClient, '/small');
      assert.ok(!retried.isError);
      assert.deepEqual(Buffer.from(retried.content[0].data, 'base64'), smallPng);

      // The documented setting replaces the limit. An invalid value keeps the default.
      for (const [value, limit] of [
        ['64', 64],
        ['0', 10 * 1024 * 1024],
        ['abc', 10 * 1024 * 1024],
      ]) {
        const client = new Client({ name: 'e2e-frame-limit-client', version: '1.0.0' });
        await client.connect(
          new StdioClientTransport({
            command: process.execPath,
            args: [cliBinPath, 'mcp'],
            cwd: repoRoot,
            env: { ...process.env, UI_REVIEW_KIT_MCP_MAX_IMAGE_FRAME_BYTES: value },
            stderr: 'ignore',
          }),
        );
        try {
          const small = await headImage(client, '/small');
          assert.equal(small.isError === true, limit === 64);
          const rejected = limit === 64 ? small : await headImage(client, '/');
          assert.equal(rejected.isError, true);
          assert.match(
            JSON.parse(rejected.content[0].text).message,
            new RegExp('limit of ' + limit + ' bytes'),
          );
        } finally {
          await client.close();
        }
      }
      const mcpAuditOut = path.join(tempDir, 'mcp-audit');
      const auditRes = await mcpClient.callTool({
        name: 'audit_url',
        arguments: { url: baseUrl + '/pricing', viewports: ['mobile'], out: mcpAuditOut },
      });
      assert.ok(!auditRes.isError, JSON.stringify(auditRes));
      const audit = JSON.parse(auditRes.content[0].text);
      assert.equal(audit.ok, true);
      assert.equal(audit.checks.length, 1);
      assert.ok(audit.checks[0].accessibility.passed > 0);
      assert.ok(audit.nextSteps.length);
      for (const file of [
        audit.reportHtmlPath,
        audit.reportJsonPath,
        audit.checks[0].screenshotPath,
      ])
        assert.ok(existsSync(file), file);
      assert.match(audit.nextSteps.join(' '), /get_visual_diff with kind "audit"/);
      const auditImage = await mcpClient.callTool({
        name: 'get_visual_diff',
        arguments: { out: audit.out, route: '/pricing', viewport: 'mobile', kind: 'audit' },
      });
      assert.ok(!auditImage.isError, JSON.stringify(auditImage.content.at(-1)));
      assert.ok(
        Buffer.from(auditImage.content[0].data, 'base64').equals(
          readFileSync(audit.checks[0].screenshotPath),
        ),
      );
      const auditDown = await mcpClient.callTool({
        name: 'audit_url',
        arguments: { url: unreachableUrl, out: mcpAuditOut },
      });
      assert.equal(auditDown.isError, true);
      assert.equal(JSON.parse(auditDown.content[0].text).code, 'NAVIGATION_FAILED');

      const planPath = path.join(tempDir, 'mcp-plan.json');
      const visible = [{ action: 'visible', selector: 'main' }];
      writeFileSync(
        planPath,
        JSON.stringify({
          base: baseUrl,
          head: baseUrl,
          routes: ['/', '/pricing'],
          viewport: 'mobile',
          roles: [
            { name: 'guest', expectedStatus: 200, steps: visible },
            { name: 'broken', steps: [{ action: 'click', selector: '[' }] },
          ],
        }),
      );
      const scenarioRes = await mcpClient.callTool({
        name: 'run_scenario',
        arguments: { plan: planPath, out: path.join(tempDir, 'mcp-roles') },
      });
      assert.ok(!scenarioRes.isError, JSON.stringify(scenarioRes));
      const scenario = JSON.parse(scenarioRes.content[0].text);
      assert.equal(scenario.exitCode, 2);
      const [guest, broken] = scenario.results;
      assert.equal(guest.exitCode, 0, JSON.stringify(guest));
      assert.equal(guest.review.checks.length, 2);
      assert.equal(broken.failure.reason, 'STEP_FAILED');
      const roleImage = await mcpClient.callTool({
        name: 'get_visual_diff',
        arguments: { out: guest.out, route: '/pricing', viewport: 'mobile', kind: 'head' },
      });
      assert.equal(roleImage.content[0].type, 'image');

      const historyRes = await mcpClient.callTool({
        name: 'compare_history',
        arguments: { reports: [guest.review.reportJsonPath, mcpCompareJson.reportJsonPath] },
      });
      assert.ok(!historyRes.isError, JSON.stringify(historyRes));
      const { history, nextSteps } = historyRes.structuredContent;
      assert.equal(history.length, 2);
      assert.equal(history[0].delta, null);
      // The scenario checked / and /pricing on the base build. The comparison covers /pricing only.
      assert.equal(history[1].delta.removed, 1);
      assert.equal(history[1].delta.newVisualChanges, 1);
      assert.match(nextSteps.join(' '), /Coverage changed in report 2/);

      const mcpTraversalRes = await mcpClient.callTool({
        name: 'get_visual_diff',
        arguments: {
          route: '../escape',
          viewport: 'mobile',
          kind: 'diff',
          out: mcpCompareOut,
        },
      });
      assert.equal(mcpTraversalRes.isError, true);

      const mcpMissingRes = await mcpClient.callTool({
        name: 'get_visual_diff',
        arguments: {
          route: '/does-not-exist',
          viewport: 'mobile',
          kind: 'diff',
          out: mcpCompareOut,
        },
      });
      assert.equal(mcpMissingRes.isError, true);

      const mcpUnreachableRes = await mcpClient.callTool({
        name: 'inspect_url',
        arguments: {
          url: unreachableUrl,
          routes: ['/'],
          viewports: ['desktop'],
          timeout: 4000,
        },
      });
      assert.equal(mcpUnreachableRes.isError, true);
      const unreachableErr = JSON.parse(mcpUnreachableRes.content[0].text);
      assert.equal(unreachableErr.code, 'NAVIGATION_FAILED');
      assert.match(unreachableErr.hint, /url/);

      await checkAgentRecheck(mcpClient, tempDir);
      await checkRoleViews(mcpClient, cliBinPath, tempDir);
      await checkGitReview(mcpClient, tempDir);

      assert.equal(
        mcpTransportErrors.length,
        0,
        `Unexpected MCP STDIO transport errors (stdout noise?): ${mcpTransportErrors.map((e) => e.message).join('; ')}\nstderr:\n${mcpStderr.join('')}`,
      );
    } finally {
      await mcpClient.close();
    }
  });

  part('setup command that outlives the run', async () => {
    if (process.platform !== 'win32') {
      const marker = path.join(tempDir, 'setup.json');
      const setup =
        "require('node:fs').writeFileSync(process.env.SETUP_MARKER, JSON.stringify({ pid: process.pid, cwd: process.cwd() })); setTimeout(() => process.exit(1), 20000)";
      const cli = spawn(
        process.execPath,
        [
          cliBinPath,
          '--base-ref',
          'HEAD',
          '--serve-cmd',
          'exit 1',
          '--base-setup-cmd',
          `exec "${process.execPath}" -e "${setup}"`,
        ],
        { cwd: repoRoot, env: { ...process.env, SETUP_MARKER: marker }, stdio: 'ignore' },
      );
      const exited = new Promise((resolve) => cli.once('exit', resolve));
      try {
        const deadline = Date.now() + 30000;
        while (!existsSync(marker) && Date.now() < deadline && cli.exitCode === null) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        assert.ok(existsSync(marker), 'Setup did not start');
        cli.kill('SIGTERM');
        assert.equal(await exited, 143);
        const { pid, cwd } = JSON.parse(readFileSync(marker, 'utf8'));
        assert.equal(existsSync(cwd), false);
        assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
        rmSync(marker);
      } finally {
        if (cli.exitCode === null) cli.kill('SIGTERM');
        if (existsSync(marker)) {
          const { pid } = JSON.parse(readFileSync(marker, 'utf8'));
          try {
            process.kill(pid, 'SIGKILL');
          } catch (error) {
            assert.equal(error.code, 'ESRCH');
          }
        }
      }
    }
  });

  part('interrupted comparison', async () => {
    if (process.platform === 'win32') return;
    // A busy system can need a moment to remove a process that was killed.
    const hasEnded = async (pid) => {
      for (let i = 0; i < 100; i += 1) {
        try {
          process.kill(pid, 0);
        } catch (error) {
          return error.code === 'ESRCH';
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return false;
    };
    const cwd = path.join(tempDir, 'interrupted');
    mkdirSync(cwd);
    const git = (...args) => {
      const r = spawnSync(
        'git',
        ['-c', 'user.name=E2E', '-c', 'user.email=e2e@example.com', ...args],
        {
          cwd,
          encoding: 'utf8',
        },
      );
      assert.equal(r.status, 0, r.stderr);
      return r.stdout;
    };
    git('init', '-q');
    // The server ignores the polite signal and leaves the browser waiting for the page. With HANG
    // it does not even answer the first request, so the comparison waits for it to start.
    writeFileSync(
      path.join(cwd, 'server.cjs'),
      `process.on('SIGTERM', () => {});
      require('node:http').createServer((request, response) => {
        const starts = !/Chrome/.test(request.headers['user-agent']);
        if (starts && !process.env.HANG) return response.end('ready');
        require('node:fs').writeFileSync(process.env.MARKERS + '/' + process.pid, process.cwd());
      }).listen(process.env.PORT, '127.0.0.1');`,
    );
    git('add', '.');
    git('commit', '-qm', 'server');
    for (const [signal, code, env] of [
      ['SIGINT', 130, {}],
      ['SIGHUP', 129, {}],
      ['SIGINT', 130, { HANG: '1' }],
    ]) {
      const markers = path.join(tempDir, 'markers-' + signal + (env.HANG ?? ''));
      mkdirSync(markers);
      const cli = spawn(
        process.execPath,
        [cliBinPath, '--base-ref', 'HEAD', '--serve-cmd', 'node server.cjs', '--no-open'],
        { cwd, env: { ...process.env, ...env, MARKERS: markers }, stdio: 'ignore' },
      );
      const exited = new Promise((resolve) => cli.once('exit', resolve));
      // A server names its folder in a file with its process id. The file is empty for a moment.
      const folderOf = (pid) => readFileSync(path.join(markers, String(pid)), 'utf8');
      const deadline = Date.now() + 20000;
      while (
        readdirSync(markers).filter(folderOf).length < 2 &&
        Date.now() < deadline &&
        cli.exitCode === null
      )
        await new Promise((resolve) => setTimeout(resolve, 50));
      const servers = readdirSync(markers).map(Number);
      const folders = servers.map(folderOf);
      try {
        assert.equal(servers.length, 2, 'The browser did not reach both servers');
        cli.kill(signal);
        // One Ctrl+C in a terminal arrives twice with npm and npx, which pass the signal on.
        await new Promise((resolve) => setTimeout(resolve, 50));
        cli.kill(signal);
        assert.equal(await exited, code);
        for (const pid of servers) assert.ok(await hasEnded(pid), `Server ${pid} still runs`);
        assert.deepEqual(folders.filter(existsSync), [realpathSync(cwd)]);
        assert.equal(git('worktree', 'list', '--porcelain').match(/^worktree /gm).length, 1);
      } finally {
        cli.kill('SIGKILL');
        for (const pid of servers)
          try {
            process.kill(pid, 'SIGKILL');
          } catch (error) {
            assert.equal(error.code, 'ESRCH');
          }
      }
    }
  });

  part('missing browser, init and doctor', async () => {
    const emptyCache = path.join(tempDir, 'empty-browser-cache');
    // Playwright keeps its two temp folders when the executable is missing, so they go in tempDir.
    const missingBrowserEnv = {
      ...process.env,
      PLAYWRIGHT_BROWSERS_PATH: emptyCache,
      TMPDIR: tempDir,
      TEMP: tempDir,
      TMP: tempDir,
    };
    const missingBrowser = await runCli(
      ['inspect', 'http://127.0.0.1:4173', '--no-config', '--json'],
      { env: missingBrowserEnv },
    );
    assert.equal(missingBrowser.status, 2);
    const browserError = JSON.parse(missingBrowser.stdout).error;
    assert.equal(browserError.code, 'BROWSER_MISSING');
    const version = createRequire(cliBinPath)('playwright/package.json').version;
    assert.equal(browserError.hint, 'pnpm dlx playwright@' + version + ' install chromium');
    assert.doesNotMatch(missingBrowser.stdout, /npx|empty-browser-cache/);
    const planFile = path.join(tempDir, 'missing-browser-plan.json');
    writeFileSync(
      planFile,
      JSON.stringify({
        base: 'http://127.0.0.1:4173',
        head: 'http://127.0.0.1:4174',
        roles: [{ name: 'member' }],
      }),
    );
    for (const args of [
      ['scenario', planFile],
      ['audit', 'http://127.0.0.1:4173', '--json'],
    ]) {
      const r = await runCli([...args, '--out', path.join(tempDir, 'missing-' + args[0])], {
        env: missingBrowserEnv,
      });
      assert.equal(r.status, 2);
      const payload = JSON.parse(r.stdout);
      assert.equal(payload.exitCode, 2);
      const detail = args[0] === 'scenario' ? payload.results[0].error : payload.error;
      assert.ok(detail.includes(browserError.hint), detail);
      assert.doesNotMatch(r.stdout, /empty-browser-cache|npx/);
    }
    // init and doctor on an empty project, with the packaged guide and the real browser.
    const project = path.join(tempDir, 'project');
    mkdirSync(project);
    const setup = async (args, code, env = process.env) => {
      const r = await runCli([...args, '--json'], { cwd: project, env });
      assert.equal(r.status, code, r.stdout + r.stderr);
      return JSON.parse(r.stdout);
    };
    const statuses = ({ checks }) =>
      Object.fromEntries(checks.map((check) => [check.name, check.status]));
    assert.equal(statuses(await setup(['doctor'], 1)).skill, 'warning');
    const created = await setup(['init'], 0);
    assert.deepEqual(
      created.files.map((file) => file.action),
      ['created', 'created', 'created'],
    );
    assert.ok(created.mcp.mcpServers['ui-review-kit'].args.includes('mcp'));
    assert.deepEqual(statuses(await setup(['doctor'], 0)), {
      node: 'ok',
      chromium: 'ok',
      config: 'ok',
      skill: 'ok',
    });
    const guidePath = path.join(project, '.agents/skills/ui-review-kit/SKILL.md');
    const guide = readFileSync(guidePath, 'utf8');
    writeFileSync(guidePath, guide.replace(/matches version [\d.]+\./, 'matches version 0.1.0.'));
    assert.equal(statuses(await setup(['doctor'], 1)).skill, 'warning');
    assert.equal((await setup(['init', '--skill'], 0)).files[0].action, 'skipped');
    assert.equal((await setup(['init', '--skill', '--force'], 0)).files[0].action, 'updated');
    assert.equal(readFileSync(guidePath, 'utf8'), guide);
    const noBrowser = await setup(['doctor'], 2, missingBrowserEnv);
    assert.equal(statuses(noBrowser).chromium, 'error');
    assert.ok(JSON.stringify(noBrowser).includes(browserError.hint));
  });

  part('failed comparison and its report', async () => {
    const failOutDir = path.join(tempDir, 'base-vs-head');
    const failRun = await runCli([
      '--base',
      baseUrl,
      '--head',
      headUrl,
      '--routes',
      '/,/pricing',
      '--out',
      failOutDir,
      '--no-open',
      '--json',
    ]);

    assert.equal(
      failRun.status,
      1,
      `Expected exit code 1 for base vs head regressions, got ${failRun.status}.\nstderr: ${failRun.stderr}\nstdout: ${failRun.stdout}`,
    );

    const jsonOutput = JSON.parse(failRun.stdout);
    assert.equal(jsonOutput.summary.status, 'fail');
    assert.ok(jsonOutput.summary.visualChanges > 0);
    assert.ok(jsonOutput.summary.newConsoleErrors > 0);
    assert.ok(jsonOutput.summary.newLayoutIssues > 0);
    assert.ok(jsonOutput.summary.networkRegressions > 0);

    const failJsonPath = path.join(failOutDir, 'report.json');
    const failHtmlPath = path.join(failOutDir, 'report.html');
    assert.ok(existsSync(failJsonPath), 'Missing fail report.json');
    assert.ok(existsSync(failHtmlPath), 'Missing fail report.html');

    const reportJson = JSON.parse(readFileSync(failJsonPath, 'utf8'));
    assert.equal(reportJson.schemaVersion, '0.1');
    assert.equal(reportJson.summary.status, 'fail');

    const reportHtml = readFileSync(failHtmlPath, 'utf8');
    assert.ok(reportHtml.includes('window.__UI_REVIEW_KIT_REPORT__='));
    assert.ok(!reportHtml.includes('<!--__UI_REVIEW_KIT_REPORT__-->'));

    const { chromium } = await import(
      pathToFileURL(path.join(repoRoot, 'packages/cli/node_modules/playwright/index.mjs')).href
    );
    const browser = await chromium.launch({ headless: true });
    try {
      const { discoverRoutes } = await import('../packages/core/dist/index.js');
      const fixture = createHttpServer((_request, response) => {
        response.setHeader('Content-Type', 'text/html');
        response.end('<base href="/docs/"><a href="#intro">Intro</a><a href="guide?q=1">Guide</a>');
      });
      await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
      try {
        const routes = await discoverRoutes(`http://127.0.0.1:${fixture.address().port}`, {
          browser,
          maxRoutes: 2,
        });
        assert.deepEqual(routes, ['/', '/docs/guide']);
      } finally {
        fixture.close();
      }
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.context().setOffline(true);
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));
      await page.goto(pathToFileURL(failHtmlPath).href, { waitUntil: 'load' });
      const bodyText = await page.locator('body').innerText();
      assert.equal(
        pageErrors.length,
        0,
        `Unexpected page errors in report.html: ${pageErrors.join('; ')}`,
      );
      assert.ok(bodyText.includes('ui-review-kit report'), 'Missing report title in rendered HTML');
      assert.ok(bodyText.includes('Policy failed'));
      await page.getByRole('button', { name: 'Slider', exact: true }).click({ timeout: 3000 });
      assert.equal(
        await page
          .locator('.slider-stage')
          .evaluate((el) => el.ownerDocument.defaultView.getComputedStyle(el).touchAction),
        'pan-y',
      );
      await page
        .getByRole('button', { name: 'Side by side', exact: true })
        .click({ timeout: 3000 });
      const expand = page.getByRole('button', { name: 'Expand comparison to the full window' });
      await expand.focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('[role="dialog"]', { timeout: 3000 });
      assert.equal(await page.locator('[role="dialog"] :focus').count(), 1);
      for (let presses = 0; presses < 40; presses += 1) {
        await page.keyboard.press('Tab');
        assert.equal(
          await page.locator('[role="dialog"] :focus').count(),
          1,
          'Focus left the expanded comparison dialog',
        );
      }
      await page.keyboard.press('Escape');
      await page.waitForSelector('[role="dialog"]', { state: 'detached', timeout: 3000 });
      assert.equal(
        await page.locator(':focus').getAttribute('aria-label'),
        'Expand comparison to the full window',
      );
      assert.ok(bodyText.includes('FAIL'), 'Missing FAIL badge in rendered HTML');
      assert.ok(bodyText.includes('/pricing'), 'Missing /pricing route in rendered HTML');
      await page.setViewportSize({ width: 320, height: 720 });
      await page.locator('.route-item').last().click();
      await page.getByRole('tab', { name: /Issues/ }).click();
      assert.equal(await page.locator('html').evaluate((el) => el.scrollWidth), 320);
      assert.ok(await page.locator('.sidebar').evaluate((el) => el.clientHeight < 360));
      await page.locator('.detail-header h2').evaluate((el) => el.prepend('/' + 'a'.repeat(120)));
      assert.equal(await page.locator('html').evaluate((el) => el.scrollWidth), 320);
      await page.keyboard.press('End');
      assert.equal(
        await page.getByRole('tab', { name: /Network/ }).getAttribute('aria-selected'),
        'true',
      );
    } finally {
      await browser.close();
    }
  });

  part('passed comparison and an invalid URL', async () => {
    const passOutDir = path.join(tempDir, 'base-vs-base');
    const passRun = await runCli([
      '--base',
      baseUrl,
      '--head',
      baseUrl,
      '--routes',
      '/,/pricing',
      '--out',
      passOutDir,
      '--no-open',
    ]);

    assert.equal(
      passRun.status,
      0,
      `Expected exit code 0 for base vs base, got ${passRun.status}.\nstderr: ${passRun.stderr}`,
    );
    assert.ok(passRun.stdout.includes('ui-review-kit summary: PASS'));
    const passReportJson = JSON.parse(readFileSync(path.join(passOutDir, 'report.json'), 'utf8'));
    assert.equal(passReportJson.summary.status, 'pass');
    assert.ok(existsSync(path.join(passOutDir, 'report.html')));

    const invalidRun = await runCli(['--base', 'file:///etc/passwd', '--head', baseUrl]);
    assert.equal(
      invalidRun.status,
      2,
      `Expected exit code 2 for invalid URL, got ${invalidRun.status}`,
    );
  });

  part('inspect', async () => {
    const inspectPassOutDir = path.join(tempDir, 'inspect-pass');
    const inspectPassRun = await runCli([
      'inspect',
      baseUrl,
      '--routes',
      '/',
      '--viewports',
      'desktop,1280x800',
      '--concurrency',
      '2',
      '--out',
      inspectPassOutDir,
      '--json',
    ]);
    assert.equal(
      inspectPassRun.status,
      0,
      `Expected exit code 0 for inspect pass, got ${inspectPassRun.status}.\nstderr: ${inspectPassRun.stderr}\nstdout: ${inspectPassRun.stdout}`,
    );
    assert.ok(!inspectPassRun.stdout.includes('data:image/png;base64'));
    const inspectPassJson = JSON.parse(inspectPassRun.stdout);
    assert.equal(inspectPassJson.ok, true);
    assert.equal(inspectPassJson.exitCode, 0);
    assert.equal(inspectPassJson.mode, 'inspect');
    assert.equal(inspectPassJson.checks.length, 2);
    assert.equal(inspectPassJson.checks[1].viewport, '1280x800');
    for (const check of inspectPassJson.checks) {
      assert.ok(
        existsSync(check.screenshotPath),
        `Missing inspect screenshot: ${check.screenshotPath}`,
      );
    }

    const inspectFailOutDir = path.join(tempDir, 'inspect-fail');
    const inspectFailRun = await runCli([
      'inspect',
      '--url',
      headUrl,
      '--routes',
      '/pricing',
      '--viewports',
      'mobile',
      '--out',
      inspectFailOutDir,
      '--json',
    ]);
    assert.equal(
      inspectFailRun.status,
      1,
      `Expected exit code 1 for inspect head /pricing regressions, got ${inspectFailRun.status}.\nstderr: ${inspectFailRun.stderr}\nstdout: ${inspectFailRun.stdout}`,
    );
    const inspectFailJson = JSON.parse(inspectFailRun.stdout);
    assert.equal(inspectFailJson.ok, false);
    assert.equal(inspectFailJson.exitCode, 1);
    assert.equal(inspectFailJson.mode, 'inspect');
    assert.ok(inspectFailJson.summary.layoutIssues > 0);
    assert.ok(inspectFailJson.summary.consoleErrors > 0);
    assert.ok(inspectFailJson.summary.networkErrors > 0);
    assert.ok(existsSync(inspectFailJson.checks[0].screenshotPath));
  });

  part('inspect with a crawl', async () => {
    const inspectCrawlOutDir = path.join(tempDir, 'inspect-crawl');
    const inspectCrawlRun = await runCli([
      'inspect',
      baseUrl,
      '--crawl',
      '--viewports',
      'desktop',
      '--out',
      inspectCrawlOutDir,
      '--json',
    ]);
    assert.equal(
      inspectCrawlRun.status,
      0,
      `Expected exit code 0 for inspect --crawl on base, got ${inspectCrawlRun.status}.\nstderr: ${inspectCrawlRun.stderr}\nstdout: ${inspectCrawlRun.stdout}`,
    );
    const inspectCrawlJson = JSON.parse(inspectCrawlRun.stdout);
    const crawledRoutes = inspectCrawlJson.checks.map((c) => c.route);
    assert.ok(crawledRoutes.includes('/'), `Expected / in crawled routes: ${crawledRoutes}`);
    assert.ok(
      crawledRoutes.includes('/pricing'),
      `Expected /pricing in crawled routes: ${crawledRoutes}`,
    );

    const inspectCrawlMaxOutDir = path.join(tempDir, 'inspect-crawl-max1');
    const inspectCrawlMaxRun = await runCli([
      'inspect',
      baseUrl,
      '--crawl',
      '--max-routes',
      '1',
      '--viewports',
      'desktop',
      '--out',
      inspectCrawlMaxOutDir,
      '--json',
    ]);
    assert.equal(inspectCrawlMaxRun.status, 0);
    const inspectCrawlMaxJson = JSON.parse(inspectCrawlMaxRun.stdout);
    assert.equal(inspectCrawlMaxJson.checks.length, 1);
  });

  await Promise.all(parts);
});

// Runs the tools that 0.11.0 added through one stdio client. Pass the folder of an installed
// package to check a published version. The default is the local build.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deleteFolder } from './delete-folder.mjs';

const installed = realpathSync(
  process.argv[2] ?? fileURLToPath(new URL('../packages/cli', import.meta.url)),
);
const load = createRequire(path.join(installed, 'package.json'));
const { Client } = load('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = load('@modelcontextprotocol/sdk/client/stdio.js');
const cli = path.join(installed, 'dist/index.js');
const cwd = mkdtempSync(path.join(tmpdir(), 'urk-mcp-tools-'));
const token = 'Bearer mcp-tools-fixture';
const client = new Client({ name: 'mcp-tools-check', version: '1' });
const servers = ['#fff', '#cde'].map((color) =>
  createServer((req, res) => {
    const signedIn = req.headers.authorization === token;
    res.setHeader('Content-Type', 'text/html');
    res.end(
      `<!doctype html><html lang="en"><title>Tools</title><body style="background:${color}">` +
        `<main id="${signedIn ? 'workspace' : 'sign-in'}"><h1>Page</h1></main>`,
    );
  }),
);

async function call(name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, `${name}: ${JSON.stringify(result.content)}`);
  assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text), name);
  assert.ok(!JSON.stringify(result).includes(token), name);
  return result.structuredContent;
}

try {
  const [base, head] = await Promise.all(
    servers.map(
      (server) =>
        new Promise((resolve, reject) => {
          server.once('error', reject);
          server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
        }),
    ),
  );
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [cli, 'mcp'],
      cwd,
      env: { ...process.env, TOOLS_AUTH: token },
    }),
  );
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((tool) => tool.name),
    [
      'inspect_url',
      'compare_urls',
      'compare_git_ref',
      'get_visual_diff',
      'audit_url',
      'run_scenario',
      'compare_history',
    ],
  );

  await call('audit_url', { url: head, viewports: ['mobile'], out: 'audit' });
  const image = await client.callTool({
    name: 'get_visual_diff',
    arguments: { out: 'audit', route: '/', viewport: 'mobile', kind: 'audit' },
  });
  assert.ok(!image.isError, JSON.stringify(image.content));
  assert.equal(image.content[0].mimeType, 'image/png');

  writeFileSync(
    path.join(cwd, 'plan.json'),
    JSON.stringify({
      base,
      head,
      viewport: 'mobile',
      roles: [
        { name: 'guest', steps: [{ action: 'visible', selector: '#sign-in' }] },
        {
          name: 'member',
          headerEnv: { Authorization: 'TOOLS_AUTH' },
          steps: [{ action: 'visible', selector: '#workspace' }],
        },
      ],
    }),
  );
  const scenario = await call('run_scenario', { plan: 'plan.json', out: 'roles' });
  assert.deepEqual(
    scenario.results.map(({ role, exitCode }) => [role, exitCode]),
    [
      // The background differs between the builds, so both roles finish with a visual change.
      ['guest', 1],
      ['member', 1],
    ],
  );
  const index = readFileSync(scenario.indexHtmlPath, 'utf8');
  for (const { role, review } of scenario.results) {
    assert.ok(index.includes(`${role}/report.html`), role);
    for (const text of [index, readFileSync(review.reportJsonPath, 'utf8')])
      assert.ok(!text.includes(token), role);
  }

  const { history } = await call('compare_history', {
    reports: scenario.results.map(({ review }) => review.reportJsonPath),
  });
  assert.equal(history.length, 2);
  assert.equal(history[1].delta.added, 0);

  // A project without the agent guide has one warning, and init clears it.
  const run = (code, ...args) => {
    const r = spawnSync(process.execPath, [cli, ...args, '--json'], { cwd, encoding: 'utf8' });
    assert.equal(r.status, code, r.stdout + r.stderr);
    return JSON.parse(r.stdout);
  };
  const { version } = load('./package.json');
  assert.equal(run(1, 'doctor').version, version);
  run(0, 'init');
  assert.ok(existsSync(path.join(cwd, 'ui-review-kit.config.json')));
  assert.equal(run(0, 'doctor').ok, true);
  console.log(
    'MCP tools check passed: 7 tools, audit image, headerEnv, index, history and doctor.',
  );
} finally {
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
  await client.close();
  await deleteFolder(cwd);
}

import { checkAgentRecheck, checkRoleViews, checkGitReview } from './check-review-fixtures.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Resolve the dependencies that shipped with the CLI, even with pnpm's isolated layout.
export async function checkAgentReview(cwd) {
  const load = createRequire(
    realpathSync(path.join(cwd, 'node_modules/ui-review-kit/package.json')),
  );
  const { Client } = load('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = load('@modelcontextprotocol/sdk/client/stdio.js');
  const { chromium } = load('playwright');

  const installer = path.join(path.dirname(load.resolve('playwright/package.json')), 'cli.js');
  execFileSync(process.execPath, [installer, 'install', 'chromium'], { cwd, stdio: 'inherit' });
  const client = new Client({ name: 'package-check', version: '1' });
  const servers = ['red', 'blue'].map((color) =>
    createServer((_req, res) => {
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><body style="background:' + color + '">Review</body>');
    }),
  );
  let browser;
  try {
    const [baseUrl, headUrl] = await Promise.all(
      servers.map(
        (server) =>
          new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', () =>
              resolve('http://127.0.0.1:' + server.address().port),
            );
          }),
      ),
    );
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [path.join(cwd, 'node_modules/ui-review-kit/dist/index.js'), 'mcp'],
        cwd,
      }),
    );
    assert.equal(client.getServerVersion()?.version, load('./package.json').version);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name).sort(), [
      'compare_git_ref',
      'compare_urls',
      'get_visual_diff',
      'inspect_url',
    ]);
    const out = path.join(cwd, 'review');
    const result = await client.callTool({
      name: 'compare_urls',
      arguments: { baseUrl, headUrl, routes: ['/'], viewports: ['mobile'], failOn: 'visual', out },
    });
    assert.ok(!result.isError);
    const text = result.content[0].text;
    assert.ok(!text.includes('base64'));
    const review = JSON.parse(text);
    assert.equal(review.ok, false);
    assert.equal(review.checks[0].visual.changed, true);
    const image = await client.callTool({
      name: 'get_visual_diff',
      arguments: { out, route: '/', viewport: 'mobile', kind: 'overlay' },
    });
    assert.equal(image.content[0].type, 'image');
    assert.equal(image.content[0].mimeType, 'image/png');
    const dist = realpathSync(path.join(cwd, 'node_modules/ui-review-kit/dist'));
    await checkAgentRecheck(client, cwd);
    await checkRoleViews(client, path.join(dist, 'index.js'), cwd);
    const checkout = await checkGitReview(client, cwd);
    const helper = path.join(dist, 'skills/ui-review-kit/scripts/design-evidence.mjs');
    const evidence = JSON.parse(
      execFileSync(process.execPath, [helper, 'HEAD'], { cwd: checkout, encoding: 'utf8' }),
    );
    assert.equal(
      evidence.revision,
      execFileSync('git', ['rev-parse', 'HEAD'], { cwd: checkout, encoding: 'utf8' }).trim(),
    );
    browser = await chromium.launch();
    const page = await browser.newPage({ offline: true });
    const requests = [];
    page.on('request', (req) => {
      if (/^https?:/.test(req.url())) requests.push(req.url());
    });
    await page.goto(pathToFileURL(review.reportHtmlPath).href);
    await page
      .getByText(/Policy failed/)
      .first()
      .waitFor({ timeout: 5000 });
    assert.deepEqual(requests, []);
  } finally {
    for (const server of servers) server.close();
    await Promise.all([browser?.close(), client.close()]);
  }
}

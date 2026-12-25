import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect, vi } from 'vitest';
import { PNG } from 'pngjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { reportServer, serveReport } from './report-http.js';

it('serves one immutable comparison to an authenticated MCP client', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'urk-http-'));
  const file = path.join(dir, 'report.json');
  const token = randomBytes(32).toString('hex');
  const png = PNG.sync.write(new PNG({ width: 1, height: 1 })).toString('base64');
  const url = 'data:image/png;base64,' + png;
  // A report with large screenshots links its files.
  const mask = PNG.sync.write(new PNG({ width: 2, height: 1 }));
  const images = path.join(dir, 'images');
  mkdirSync(images);
  writeFileSync(path.join(images, 'a-mobile-diff.png'), mask);
  const report = {
    schemaVersion: '0.1',
    createdAt: new Date().toISOString(),
    summary: {
      status: 'pass',
      totalChecks: 1,
      visualChanges: 0,
      newConsoleErrors: 0,
      newLayoutIssues: 0,
      networkRegressions: 0,
    },
    viewports: [{ name: 'mobile', width: 375, height: 812 }],
    results: [
      {
        // A site can have a page at an address such as http://host//a.
        route: '//a?private-fixture',
        viewport: 'mobile',
        screenshots: {
          changed: false,
          baseDataUrl: url,
          headDataUrl: url,
          diffDataUrl: 'images/a-mobile-diff.png',
        },
        private: 'private-fixture',
      },
    ],
  };
  writeFileSync(file, JSON.stringify(report));
  expect(() => reportServer(file, '', '1')).toThrow();
  for (const link of ['images/missing.png', 'images/../report.json', '../a.png', '/a.png', png]) {
    const [check] = report.results;
    const screenshots = { ...check!.screenshots, diffDataUrl: link };
    const other = path.join(dir, 'other.json');
    writeFileSync(other, JSON.stringify({ ...report, results: [{ ...check, screenshots }] }));
    expect(() => reportServer(other, token, '1'), link).toThrow();
  }
  const server = reportServer(file, token, '1');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const client = new Client({ name: 'test', version: '1' });
  try {
    rmSync(file);
    rmSync(images, { recursive: true });
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw Error('Missing address');
    const endpoint = new URL('http://127.0.0.1:' + addr.port + '/mcp');
    const headers = { authorization: 'Bearer ' + token };
    expect((await fetch(endpoint, { method: 'POST' })).status).toBe(401);
    const guess = { authorization: 'Bearer ' + randomBytes(32).toString('hex') };
    expect((await fetch(endpoint, { method: 'POST', headers: guess })).status).toBe(401);
    expect((await fetch(new URL('/report.json', endpoint), { headers })).status).toBe(404);
    expect(
      (await fetch(endpoint, { headers: { ...headers, origin: 'https://example.org' } })).status,
    ).toBe(403);
    await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers } }));
    const savedReportHints = {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    };
    const { tools } = await client.listTools();
    expect(Object.fromEntries(tools.map((tool) => [tool.name, tool.annotations]))).toEqual({
      get_review_summary: savedReportHints,
      get_visual_diff: savedReportHints,
    });
    const response = await client.callTool({ name: 'get_review_summary', arguments: {} });
    expect(JSON.stringify(response)).toContain('/a');
    expect(JSON.stringify(response)).not.toMatch(/base64|private-fixture/);
    const image = await client.callTool({
      name: 'get_visual_diff',
      arguments: { index: 0, kind: 'head' },
    });
    expect(image.content).toEqual([{ type: 'image', mimeType: 'image/png', data: png }]);
    const linked = await client.callTool({
      name: 'get_visual_diff',
      arguments: { index: 0, kind: 'diff' },
    });
    expect(linked.content).toEqual([
      { type: 'image', mimeType: 'image/png', data: mask.toString('base64') },
    ]);
    expect(
      (await client.callTool({ name: 'get_visual_diff', arguments: { index: 1, kind: 'diff' } }))
        .isError,
    ).toBe(true);
  } finally {
    await client.close();
    server.close();
    server.closeAllConnections();
    rmSync(dir, { force: true, recursive: true });
  }
});

it('ends with exit code 2 without a token, a report or a port to serve', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'urk-http-'));
  const report = {
    schemaVersion: '0.1',
    createdAt: new Date().toISOString(),
    summary: {
      status: 'pass',
      totalChecks: 0,
      visualChanges: 0,
      newConsoleErrors: 0,
      newLayoutIssues: 0,
      networkRegressions: 0,
    },
    viewports: [],
    results: [],
  };
  const file = path.join(dir, 'report.json');
  writeFileSync(file, JSON.stringify(report));
  const stderr = vi.fn();
  const serve = (token: string, ...args: string[]) => {
    vi.stubEnv('UI_REVIEW_KIT_MCP_TOKEN', token);
    return serveReport(['mcp-http', ...args], { stdout: vi.fn(), stderr, env: { cwd: dir } }, '1');
  };
  const token = randomBytes(32).toString('hex');
  try {
    // The report itself can be served, so each call fails for the reason it names.
    expect(() => reportServer(file, token, '1')).not.toThrow();
    expect(await serve('', 'report.json', '--port', '43110')).toBe(2);
    expect(await serve('private-fixture', 'report.json', '--port', '43110')).toBe(2);
    expect(await serve(token, 'missing.json', '--port', '43110')).toBe(2);
    expect(await serve(token, 'report.json', '--port', '0')).toBe(2);
    expect(await serve(token, 'report.json')).toBe(2);
    expect(stderr).toHaveBeenCalledTimes(5);
    for (const [message] of stderr.mock.calls) {
      expect(message).toMatch(/^Cannot serve report\. .*UI_REVIEW_KIT_MCP_TOKEN/);
      expect(message).not.toContain('private-fixture');
    }
  } finally {
    vi.unstubAllEnvs();
    rmSync(dir, { force: true, recursive: true });
  }
});

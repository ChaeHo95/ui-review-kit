import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect } from 'vitest';
import { PNG } from 'pngjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { reportServer } from './report-http.js';

it('serves one immutable comparison to an authenticated MCP client', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'urk-http-'));
  const file = path.join(dir, 'report.json');
  const token = randomBytes(32).toString('hex');
  const png = PNG.sync.write(new PNG({ width: 1, height: 1 })).toString('base64');
  const url = 'data:image/png;base64,' + png;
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
        route: '/a?private-fixture',
        viewport: 'mobile',
        screenshots: { changed: false, baseDataUrl: url, headDataUrl: url, diffDataUrl: url },
        private: 'private-fixture',
      },
    ],
  };
  writeFileSync(file, JSON.stringify(report));
  expect(() => reportServer(file, '', '1')).toThrow();
  const server = reportServer(file, token, '1');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const client = new Client({ name: 'test', version: '1' });
  try {
    rmSync(file);
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw Error('Missing address');
    const endpoint = new URL('http://127.0.0.1:' + addr.port + '/mcp');
    const headers = { authorization: 'Bearer ' + token };
    expect((await fetch(endpoint, { method: 'POST' })).status).toBe(401);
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

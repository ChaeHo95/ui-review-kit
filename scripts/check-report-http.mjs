import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';

export async function checkReportHttp(cli, report) {
  const load = createRequire(realpathSync(cli));
  const { Client } = load('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = load(
    '@modelcontextprotocol/sdk/client/streamableHttp.js',
  );
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  const token = randomBytes(32).toString('hex');
  const server = spawn(process.execPath, [cli, 'mcp-http', report, '--port', String(port)], {
    env: { ...process.env, UI_REVIEW_KIT_MCP_TOKEN: token },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const client = new Client({ name: 'package-check', version: '1' });
  const closed = once(server, 'exit');
  const lines = createInterface({ input: server.stderr });
  try {
    const endpoint = new URL('http://127.0.0.1:' + port + '/mcp');
    const [line] = await once(lines, 'line', { signal: AbortSignal.timeout(10000) });
    assert.equal(line, 'Read-only MCP report at ' + endpoint.href);
    await client.connect(
      new StreamableHTTPClientTransport(endpoint, {
        requestInit: { headers: { authorization: 'Bearer ' + token } },
      }),
    );
    const summary = await client.callTool({ name: 'get_review_summary', arguments: {} });
    assert.equal(JSON.parse(summary.content[0].text).checks[0].changed, true);
    for (const kind of ['base', 'head', 'diff']) {
      const response = await client.callTool({
        name: 'get_visual_diff',
        arguments: { index: 0, kind },
      });
      assert.equal(response.content[0].type, 'image');
      assert.equal(response.content[0].mimeType, 'image/png');
    }
  } finally {
    lines.close();
    server.kill('SIGTERM');
    const timer = setTimeout(() => server.kill('SIGKILL'), 5000);
    try {
      await client.close();
      const [code] = await closed;
      // Windows has no signals. It ends the process at once, so there is no exit code.
      assert.equal(code, process.platform === 'win32' ? null : 0);
    } finally {
      clearTimeout(timer);
    }
  }
}

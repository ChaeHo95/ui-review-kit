import { timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import type { CliIo } from './index.js';
import { comparisonSchema } from './history.js';
import { SAVED_IMAGE_TOOL } from './mcp/annotations.js';

const prefix = 'data:image/png;base64,';

/** Reads the screenshots into memory. A report with large screenshots links files in `images/`. */
function snapshotSchema(folder: string) {
  const embedded = z
    .string()
    .startsWith(prefix)
    .transform((value) => value.slice(prefix.length));
  const linked = z
    .string()
    .regex(/^images\/[\w.-]+\.png$/)
    .transform((value) => readFileSync(path.join(folder, value), 'base64'));
  const png = z.union([embedded, linked]).pipe(z.string().startsWith('iVBORw0KGgo'));
  return comparisonSchema.extend({
    results: z.array(
      z.object({
        route: z
          .string()
          .regex(/^\/(?!\/)/)
          .transform((value) => value.split(/[?#]/)[0]),
        viewport: z.string().regex(/^[\w.-]+$/),
        screenshots: z.object({
          changed: z.boolean(),
          baseDataUrl: png,
          headDataUrl: png,
          diffDataUrl: png,
        }),
      }),
    ),
  });
}

export function reportServer(filename: string, token: string, version: string) {
  if (!/^[\x21-\x7e]{32,256}$/.test(token)) throw Error('Invalid token');
  const auth = Buffer.from('Bearer ' + token);
  const { summary, createdAt, results } = snapshotSchema(path.dirname(filename)).parse(
    JSON.parse(readFileSync(filename, 'utf8')),
  );
  const checks = results.map(({ route, viewport, screenshots }, index) => ({
    index,
    route,
    viewport,
    changed: screenshots.changed,
  }));
  const text = JSON.stringify({ summary, createdAt, checks });
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.url !== '/mcp') {
      res.writeHead(404).end();
      return;
    }
    if (
      req.headers.origin !== undefined ||
      req.headers.host !== '127.0.0.1:' + req.socket.localPort
    ) {
      res.writeHead(403).end();
      return;
    }
    const provided = Buffer.from(req.headers.authorization ?? '');
    if (provided.length !== auth.length || !timingSafeEqual(auth, provided)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' }).end();
      return;
    }
    const server = new McpServer({ name: 'ui-review-kit-report', version });
    server.registerTool(
      'get_review_summary',
      {
        description: 'List the saved checks and their zero-based image indexes.',
        annotations: SAVED_IMAGE_TOOL,
        inputSchema: {},
      },
      async () => ({ content: [{ type: 'text', text }] }),
    );
    server.registerTool(
      'get_visual_diff',
      {
        description: 'Read a saved base, head or diff image by check index.',
        annotations: SAVED_IMAGE_TOOL,
        inputSchema: {
          index: z.number().int().nonnegative(),
          kind: z.enum(['base', 'head', 'diff']),
        },
      },
      async ({ index, kind }) => {
        const image = results[index]?.screenshots;
        if (!image)
          return { isError: true, content: [{ type: 'text', text: 'Unknown check index.' }] };
        return {
          content: [{ type: 'image', mimeType: 'image/png', data: image[`${kind}DataUrl`] }],
        };
      },
    );
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.once('close', () => {
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
}

export async function serveReport(argv: string[], io: CliIo, version: string): Promise<0 | 2> {
  const port = Number(argv[3]);
  try {
    if (
      argv.length !== 4 ||
      argv[2] !== '--port' ||
      !/^\d+$/.test(argv[3]) ||
      port < 1 ||
      port > 65535
    )
      throw Error('Invalid arguments');
    const server = reportServer(
      path.resolve(io.env?.cwd ?? process.cwd(), argv[1]),
      process.env.UI_REVIEW_KIT_MCP_TOKEN ?? '',
      version,
    );
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
    io.stderr('Read-only MCP report at http://127.0.0.1:' + port + '/mcp');
    const stop = () => {
      server.close();
      server.closeAllConnections();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try {
      await once(server, 'close');
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
    return 0;
  } catch {
    io.stderr(
      'Cannot serve report. Check report.json, --port and UI_REVIEW_KIT_MCP_TOKEN (32 to 256 printable characters without spaces).',
    );
    return 2;
  }
}

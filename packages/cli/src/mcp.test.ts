import type * as NodeFs from 'node:fs';
import { PNG } from 'pngjs';
import {
  mkdirSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { InspectReport, ReviewReport, runReview } from '@ui-review-kit/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLI_VERSION, formatHelp } from './index.js';
import { ServerStartError } from './git-worktree.js';
import { buildPrimaryCheckImageSlug, imageKey, writeInspectImages } from './write-images.js';
import { resolveVisualDiffImagePath, createMcpServer, type McpServerDeps } from './mcp-server.js';
import { CliUsageError, parseCliArgs } from './parse-args.js';
import { toMcpErrorResult } from './mcp/errors.js';
import { StorageStateError } from '@ui-review-kit/core';

vi.mock('node:fs', async (load) => {
  const fs = await load<typeof NodeFs>();
  return { ...fs, readSync: vi.fn(fs.readSync), readFileSync: vi.fn(fs.readFileSync) };
});

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'urk-mcp-test-'));
  tempDirs.push(dir);
  return dir;
}

function makePngBuffer(width = 6, height = 5): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrLength = Buffer.alloc(4);
  ihdrLength.writeUInt32BE(13, 0);
  const ihdrType = Buffer.from('IHDR', 'ascii');
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // RGBA
  const ihdrCrc = Buffer.alloc(4);
  const iend = Buffer.from([
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
  return Buffer.concat([signature, ihdrLength, ihdrType, ihdrData, ihdrCrc, iend]);
}

function makePngDataUrl(width = 4, height = 3): string {
  return `data:image/png;base64,${makePngBuffer(width, height).toString('base64')}`;
}

function makeInspectReport(overrides: Partial<InspectReport> = {}): InspectReport {
  return {
    schemaVersion: '0.1',
    createdAt: '2026-01-01T00:00:00.000Z',
    url: 'http://127.0.0.1:4173',
    routes: ['/'],
    viewports: [{ name: 'desktop', width: 1440, height: 900 }],
    summary: {
      totalChecks: 1,
      layoutIssues: 0,
      consoleErrors: 0,
      networkErrors: 0,
      status: 'pass',
    },
    results: [
      {
        route: '/',
        viewport: 'desktop',
        url: 'http://127.0.0.1:4173/',
        status: 'pass',
        screenshot: makePngBuffer(8, 6),
        layoutIssues: [],
        consoleIssues: [],
        failedRequests: [],
      },
    ],
    ...overrides,
  };
}

function makeReviewReport(overrides: Partial<ReviewReport> = {}): ReviewReport {
  const dataUrl = makePngDataUrl(6, 5);
  return {
    schemaVersion: '0.1',
    createdAt: '2026-01-01T00:00:00.000Z',
    baseUrl: 'http://127.0.0.1:4173',
    headUrl: 'http://127.0.0.1:4174',
    routes: ['/pricing'],
    viewports: [{ name: 'mobile', width: 375, height: 812 }],
    summary: {
      totalChecks: 1,
      visualChanges: 1,
      newConsoleErrors: 1,
      newLayoutIssues: 1,
      networkRegressions: 1,
      status: 'fail',
    },
    results: [
      {
        route: '/pricing',
        viewport: 'mobile',
        baseUrl: 'http://127.0.0.1:4173/pricing',
        headUrl: 'http://127.0.0.1:4174/pricing',
        screenshots: {
          baseDataUrl: dataUrl,
          headDataUrl: dataUrl,
          diffDataUrl: dataUrl,
          width: 6,
          height: 5,
          baseWidth: 6,
          baseHeight: 5,
          headWidth: 6,
          headHeight: 5,
          diffPixels: 12,
          diffRatio: 0.4,
          overlapDiffPixels: 12,
          overlapDiffRatio: 0.4,
          paddingDiffPixels: 0,
        },
        newLayoutIssues: [
          {
            type: 'horizontal-overflow',
            selector: '.promo-banner',
            detail: 'Document scrollWidth (520px) exceeds viewport width (375px).',
          },
        ],
        existingLayoutIssues: [],
        newConsoleIssues: [
          {
            source: 'console',
            level: 'error',
            message: 'Pricing load failed',
            fingerprint: 'console:error:pricing load failed',
          },
        ],
        existingConsoleIssues: [],
        networkDiff: {
          added: [],
          removed: [],
          statusChanged: [
            {
              method: 'GET',
              path: '/api/plans',
              baseStatus: 200,
              headStatus: 500,
              isRegression: true,
            },
          ],
          responseKeysChanged: [],
        },
      },
    ],
    ...overrides,
  };
}

function writeViewerTemplate(dir: string): string {
  const templatePath = path.join(dir, 'viewer-template.html');
  writeFileSync(
    templatePath,
    '<!doctype html><html><body><!--__UI_REVIEW_KIT_REPORT__--></body></html>',
    'utf8',
  );
  return templatePath;
}

async function connectTestMcp(deps: McpServerDeps) {
  const server = createMcpServer(deps);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  // Every JSON result in this file must carry the same object in both forms.
  const callTool = client.callTool.bind(client);
  client.callTool = (async (...args: Parameters<typeof callTool>) => {
    const result = await callTool(...args);
    if (!result.isError && args[0].name !== 'get_visual_diff') {
      const [block] = result.content as Array<{ text: string }>;
      expect(result.structuredContent).toEqual(JSON.parse(block!.text));
    }
    return result;
  }) as typeof client.callTool;
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('CLI mcp subcommand parsing and help', () => {
  it('parses mcp subcommand and supports --help and --version', () => {
    expect(parseCliArgs(['mcp'])).toEqual({ kind: 'mcp' });
    expect(parseCliArgs(['mcp', '--help'])).toEqual({ kind: 'help' });
    expect(parseCliArgs(['mcp', '-v'])).toEqual({ kind: 'version' });
    expect(() => parseCliArgs(['mcp', '--unknown'])).toThrow(CliUsageError);
  });

  it('documents inspect and mcp subcommands in --help output', () => {
    const help = formatHelp();
    expect(help).toContain('ui-review-kit inspect <url> [options]');
    expect(help).toContain('ui-review-kit mcp');
    expect(help).toContain('--no-crawl');
    for (const name of [
      'compare_git_ref, get_visual_diff',
      'audit_url, run_scenario, compare_history',
    ])
      expect(help).toContain(name);
  });
});

describe('MCP server tools', () => {
  it('lists every tool with its hints and expected input schema', async () => {
    const { client, close } = await connectTestMcp({});
    try {
      expect(client.getServerVersion()?.version).toBe(CLI_VERSION);
      const result = await client.listTools();
      const toolNames = result.tools.map((tool) => tool.name);
      expect(toolNames).toEqual([
        'inspect_url',
        'compare_urls',
        'compare_git_ref',
        'get_visual_diff',
        'audit_url',
        'run_scenario',
        'compare_history',
      ]);

      expect(client.getInstructions()).toMatch(/nextSteps.*captureWarnings/);
      expect(client.getInstructions()).toContain('get_visual_diff');
      // Every hint is stated, so no client falls back to a protocol default.
      const urlCheckHints = {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      };
      const savedFileHints = {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      };
      expect(Object.fromEntries(result.tools.map((tool) => [tool.name, tool.annotations]))).toEqual(
        {
          inspect_url: urlCheckHints,
          compare_urls: urlCheckHints,
          // Runs serveCmd and baseSetupCmd in a shell, so a client should ask before each call.
          compare_git_ref: {
            readOnlyHint: false,
            destructiveHint: true,
            idempotentHint: false,
            openWorldHint: true,
          },
          get_visual_diff: savedFileHints,
          compare_history: savedFileHints,
          audit_url: urlCheckHints,
          // Clicks and types in the target app, so it can change application data.
          run_scenario: {
            readOnlyHint: false,
            destructiveHint: true,
            idempotentHint: false,
            openWorldHint: true,
          },
        },
      );
      // Extra fields must stay valid, so a later version can add one.
      for (const { name, outputSchema } of result.tools) {
        if (name === 'get_visual_diff') {
          expect(outputSchema).toBeUndefined();
          continue;
        }
        expect(outputSchema, name).toMatchObject({ type: 'object' });
        expect(outputSchema?.required, name).toEqual(
          expect.arrayContaining(['exitCode', 'nextSteps']),
        );
        expect(JSON.stringify(outputSchema), name).not.toContain('"additionalProperties":false');
      }
      const historyTool = result.tools.find((t) => t.name === 'compare_history');
      expect(historyTool?.inputSchema.required).toEqual(['reports']);
      expect(historyTool?.inputSchema.properties).toMatchObject({
        reports: { type: 'array', minItems: 2 },
      });
      const auditTool = result.tools.find((t) => t.name === 'audit_url');
      expect(auditTool?.inputSchema.required).toEqual(['url']);
      expect(Object.keys(auditTool?.inputSchema.properties ?? {}).sort()).toEqual([
        'colorScheme',
        'failOn',
        'headers',
        'out',
        'storageState',
        'url',
        'viewports',
      ]);
      const scenarioTool = result.tools.find((t) => t.name === 'run_scenario');
      expect(scenarioTool?.inputSchema.required).toEqual(['plan']);
      expect(Object.keys(scenarioTool?.inputSchema.properties ?? {}).sort()).toEqual([
        'colorScheme',
        'out',
        'plan',
      ]);
      const inspectTool = result.tools.find((t) => t.name === 'inspect_url');
      expect(inspectTool?.inputSchema.required).toEqual(['url']);
      expect(inspectTool?.inputSchema.properties).toMatchObject({
        url: expect.any(Object),
        routes: expect.any(Object),
        crawl: expect.any(Object),
        maxRoutes: expect.any(Object),
        viewports: expect.any(Object),
        mask: expect.any(Object),
        storageState: expect.any(Object),
        headers: expect.any(Object),
        timeout: expect.any(Object),
        concurrency: expect.any(Object),
        out: expect.any(Object),
      });

      const compareTool = result.tools.find((t) => t.name === 'compare_urls');
      expect(compareTool?.inputSchema.required).toEqual(['baseUrl', 'headUrl']);
      for (const tool of [compareTool, result.tools.find((t) => t.name === 'compare_git_ref')]) {
        expect(tool?.inputSchema.properties).toMatchObject({
          visualMinRegionPixels: { type: 'integer', minimum: 0 },
        });
      }

      for (const tool of [inspectTool, compareTool])
        expect(tool?.inputSchema.properties).toMatchObject({
          colorScheme: { type: 'string', enum: ['light', 'dark'] },
        });

      const compareGitRefTool = result.tools.find((t) => t.name === 'compare_git_ref');
      expect(compareGitRefTool?.inputSchema.required).toEqual(['serveCmd']);
      expect(compareGitRefTool?.inputSchema.properties).toMatchObject({
        colorScheme: { type: 'string', enum: ['light', 'dark'] },
      });
      expect(compareGitRefTool?.inputSchema.properties).toMatchObject({
        baseRef: expect.any(Object),
        serveCmd: expect.any(Object),
        baseSetupCmd: expect.any(Object),
        readyPath: expect.any(Object),
        readyTimeout: expect.any(Object),
        crawl: expect.any(Object),
        maxRoutes: expect.any(Object),
        cwd: expect.any(Object),
      });

      const visualTool = result.tools.find((t) => t.name === 'get_visual_diff');
      expect(visualTool?.inputSchema.required).toEqual(['route', 'viewport', 'kind']);
    } finally {
      await close();
    }
  });

  it('runs a scenario plan and returns one result and output folder per role', async () => {
    const cwd = createTempDir();
    const plan = {
      base: 'http://127.0.0.1:4173',
      head: 'http://127.0.0.1:4174',
      route: '/pricing',
      viewport: 'mobile',
      roles: [{ name: 'guest' }, { name: 'member', expectedStatus: 403 }],
    };
    writeFileSync(path.join(cwd, 'plan.json'), JSON.stringify(plan));
    // The tool takes options from the call only, so this file must have no effect.
    writeFileSync(path.join(cwd, 'ui-review-kit.config.json'), '{"colorScheme":"dark"}');
    const quiet = makeReviewReport();
    const runReviewFn = vi.fn(async (options: { expectedStatus?: number }) => ({
      ...quiet,
      summary: {
        totalChecks: 1,
        visualChanges: 0,
        newConsoleErrors: 0,
        newLayoutIssues: 0,
        networkRegressions: 0,
        status: 'pass' as const,
      },
      results: quiet.results.map((result) => ({
        ...result,
        ...(options.expectedStatus
          ? { documentStatus: { expected: options.expectedStatus, base: 403, head: 200 } }
          : {}),
      })),
    }));
    const { client, close } = await connectTestMcp({
      cwd,
      templatePath: writeViewerTemplate(cwd),
      runReviewFn,
    });
    try {
      const call = (args: Record<string, unknown>) =>
        client.callTool({ name: 'run_scenario', arguments: args }) as Promise<{
          isError?: boolean;
          content: Array<{ text: string }>;
        }>;
      const response = await call({ plan: 'plan.json', out: 'roles' });
      expect(response.isError).toBeFalsy();
      const payload = JSON.parse(response.content[0]?.text ?? '');
      expect(payload).toMatchObject({ ok: false, exitCode: 1, out: path.join(cwd, 'roles') });
      expect(payload.nextSteps.join(' ')).toContain('member');
      expect(payload.results).toMatchObject([
        { role: 'guest', exitCode: 0, out: path.join(cwd, 'roles/guest') },
        {
          role: 'member',
          exitCode: 1,
          statusMismatches: [{ side: 'head', expected: 403, actual: 200 }],
        },
      ]);
      expect(existsSync(path.join(cwd, 'roles/member/report.html'))).toBe(true);
      expect(payload.indexHtmlPath).toBe(path.join(cwd, 'roles/index.html'));
      expect(readFileSync(payload.indexHtmlPath, 'utf8')).toContain('./member/report.html');
      expect(runReviewFn.mock.calls[0]?.[0]).not.toHaveProperty('colorScheme');

      writeFileSync(path.join(cwd, 'bad.json'), '{"roles":[]}');
      writeFileSync(path.join(cwd, 'cut.json'), '{"roles":');
      for (const [file, message] of [
        ['bad.json', 'base: '],
        ['cut.json', 'not valid JSON'],
        ['missing.json', 'does not exist'],
      ]) {
        const invalid = await call({ plan: file });
        expect(invalid.isError).toBe(true);
        expect(JSON.parse(invalid.content[0]?.text ?? '')).toMatchObject({
          code: 'INVALID_ARGS',
          message: expect.stringContaining(message as string),
          hint: expect.stringContaining('plan'),
        });
      }
    } finally {
      await close();
    }
  });

  it('compares saved reports and points at new changes', async () => {
    const cwd = createTempDir();
    const save = (file: string, routes: Record<string, boolean>, networkRegressions = 0) => {
      const report = makeReviewReport();
      const result = report.results[0]!;
      const changes = Object.values(routes).filter(Boolean).length;
      writeFileSync(
        path.join(cwd, file),
        JSON.stringify({
          ...report,
          summary: {
            ...report.summary,
            totalChecks: Object.keys(routes).length,
            visualChanges: changes,
            networkRegressions,
          },
          results: Object.entries(routes).map(([route, changed]) => ({
            ...result,
            route,
            screenshots: { ...result.screenshots, changed },
          })),
        }),
      );
    };
    save('one.json', { '/a': false, '/b': false });
    save('two.json', { '/a': true, '/c': false }, 1);
    writeFileSync(path.join(cwd, 'broken.json'), '{"secret":"private-fixture"}');
    const { client, close } = await connectTestMcp({ cwd });
    const call = async (reports: string[]) => {
      const response = (await client.callTool({
        name: 'compare_history',
        arguments: { reports },
      })) as { isError?: boolean; content: Array<{ text: string }> };
      return { isError: response.isError, text: response.content[0]?.text ?? '' };
    };
    try {
      const changed = JSON.parse((await call(['one.json', path.join(cwd, 'two.json')])).text);
      expect(changed.exitCode).toBe(0);
      expect(changed.history).toHaveLength(2);
      expect(changed.history[1].delta).toMatchObject({ added: 1, removed: 1, newVisualChanges: 1 });
      const steps = changed.nextSteps.join(' ');
      expect(steps).toMatch(/report 2.*1 added.*1 removed/);
      expect(steps).toMatch(/1 new visual change/);
      expect(steps).toMatch(/network regressions/);

      const same = JSON.parse((await call(['one.json', 'one.json'])).text);
      expect(same.nextSteps.join(' ')).toMatch(/no new/i);

      for (const file of ['broken.json', 'missing.json']) {
        const { isError, text } = await call(['one.json', file]);
        expect(isError).toBe(true);
        expect(JSON.parse(text)).toMatchObject({
          code: 'INVALID_ARGS',
          message: expect.stringContaining('position 2'),
        });
        expect(text).not.toMatch(/private-fixture|broken|missing\.json/);
      }
      expect((await call(['one.json'])).isError).toBe(true);
    } finally {
      await close();
    }
  });

  it('serves an audit screenshot from its index and nothing outside the folder', async () => {
    const cwd = createTempDir();
    const images = path.join(cwd, 'out/images');
    mkdirSync(images, { recursive: true });
    const png = makePngBuffer();
    writeFileSync(path.join(images, 'audit-1.png'), png);
    writeFileSync(path.join(cwd, 'out/secret.png'), png);
    symlinkSync(path.join(cwd, 'out/secret.png'), path.join(images, 'linked.png'));
    const index = path.join(images, 'audit-index.json');
    const { client, close } = await connectTestMcp({ cwd });
    const call = async (args: Record<string, unknown>) => {
      const response = (await client.callTool({
        name: 'get_visual_diff',
        arguments: { route: '/pricing', viewport: 'mobile', kind: 'audit', out: 'out', ...args },
      })) as { isError?: boolean; content: Array<{ text?: string; data?: string }> };
      return { ...response, payload: JSON.parse(response.content.at(-1)?.text ?? '') };
    };
    try {
      // An audit without an index comes from an earlier version.
      const old = await call({});
      expect(old.payload).toMatchObject({ code: 'INVALID_ARGS' });
      expect(old.payload.message).toContain('audit_url');

      const key = imageKey('/pricing', 'mobile');
      writeFileSync(index, JSON.stringify({ [key]: 'audit-1' }));
      const found = await call({});
      expect(found.isError).toBeFalsy();
      expect(found.content[0]?.data).toBe(png.toString('base64'));
      expect(found.payload).toMatchObject({ kind: 'audit', route: '/pricing', viewport: 'mobile' });

      for (const args of [{ route: '/other' }, { viewport: 'desktop' }, { region: 0 }])
        expect((await call(args)).isError, JSON.stringify(args)).toBe(true);
      // An audit stores the encoded address. Other checks store the route as it was given.
      const encoded = '/%EA%B0%80%EA%B2%A9?q=%EA%B2%80%EC%83%89';
      for (const stored of [encoded, '/\uac00\uaca9?q=\uac80\uc0c9', '/docs/v1..v2']) {
        writeFileSync(index, JSON.stringify({ [imageKey(stored, 'mobile')]: 'audit-1' }));
        for (const route of new Set([stored, decodeURI(stored), encodeURI(decodeURI(stored))]))
          expect((await call({ route })).isError, `${stored} as ${route}`).toBeFalsy();
      }
      for (const route of ['../secret', '/a/../secret', '/..', '/a?b=/../c', '/a\\..\\b'])
        expect((await call({ route })).payload.message, route).toContain('path traversal');

      for (const slug of ['../secret', 'linked', '/etc/hosts', '..']) {
        writeFileSync(index, JSON.stringify({ [key]: slug }));
        const refused = await call({});
        expect(refused.isError, slug).toBe(true);
        expect(refused.payload.code).toBe('INVALID_ARGS');
      }
    } finally {
      await close();
    }
  });

  it.each([
    [{ url: 'file:///etc/hosts' }, 'INVALID_ARGS'],
    [{ url: 'http://user:private-fixture@127.0.0.1:9' }, 'INVALID_ARGS'],
    [{ url: 'http://127.0.0.1:9', viewports: ['wide'] }, 'INVALID_ARGS'],
    [{ url: 'http://127.0.0.1:9', headers: { 'Bad Name': 'private-fixture' } }, 'INVALID_ARGS'],
    [{ url: 'http://127.0.0.1:9', storageState: 'missing.json' }, 'INVALID_ARGS'],
  ])('rejects an invalid audit_url call before a browser starts: %j', async (args, code) => {
    const { client, close } = await connectTestMcp({ cwd: createTempDir() });
    try {
      const response = (await client.callTool({ name: 'audit_url', arguments: args })) as {
        isError?: boolean;
        content: Array<{ text: string }>;
      };
      expect(response.isError).toBe(true);
      const text = response.content[0]?.text ?? '';
      expect(JSON.parse(text)).toMatchObject({ code });
      expect(text).not.toMatch(/private-fixture|--[a-z]/);
    } finally {
      await close();
    }
  });

  it.each([
    ['/About', '/about'],
    ['/' + 'a'.repeat(300) + 'x', '/' + 'a'.repeat(300) + 'y'],
  ])('retrieves distinct images for %s and %s', (first, second) => {
    const cwd = createTempDir();
    const report = makeInspectReport();
    const routes = [first, second];
    report.results = routes.map((route, index) => ({
      ...report.results[0],
      route,
      screenshot: makePngBuffer(index + 1),
    }));
    const paths = writeInspectImages(report, cwd);
    expect(new Set(paths.map((p) => p.toLowerCase())).size).toBe(2);
    routes.forEach((route, index) => {
      const { filePath } = resolveVisualDiffImagePath({
        cwd,
        outDir: '.',
        route,
        viewport: 'desktop',
        kind: 'inspect',
      });
      expect(readFileSync(filePath)).toEqual(makePngBuffer(index + 1));
    });
  });

  it('reads only current inspect images after a slug collision', () => {
    const cwd = createTempDir();
    const report = makeInspectReport();
    const sample = report.results[0];
    report.results = ['/a-b', '/a/b'].map((route) => ({
      ...sample,
      route,
      screenshot: makePngBuffer(1),
    }));
    writeInspectImages(report, cwd);
    report.results = [{ ...sample, route: '/a/b', screenshot: makePngBuffer(3) }];
    writeInspectImages(report, cwd);
    const resolve = (route: string) =>
      resolveVisualDiffImagePath({ cwd, outDir: '.', route, viewport: 'desktop', kind: 'inspect' });
    expect(readFileSync(resolve('/a/b').filePath)).toEqual(makePngBuffer(3));
    expect(() => resolve('/a-b')).toThrow(/not found/);
  });
  it('asks the agent to confirm capture coverage before fixing a failed inspection', async () => {
    const report = makeInspectReport();
    report.summary.status = 'fail';
    report.results[0]!.status = 'fail';
    report.results[0]!.captureWarnings = ['The main document returned HTTP 403.'];
    const { client, close } = await connectTestMcp({
      cwd: createTempDir(),
      runInspectFn: async () => report,
    });
    try {
      const result = await client.callTool({ name: 'inspect_url', arguments: { url: report.url } });
      expect(result.content).toEqual([
        {
          type: 'text',
          text: expect.stringMatching(
            /"nextSteps":\["[^"]*captureWarnings.*screenshotPath.*fresh output directory/,
          ),
        },
      ]);
    } finally {
      await close();
    }
  });

  it('runs inspect_url, writes PNG screenshots, returns base64-free evidence, and hides secret headers', async () => {
    const dir = createTempDir();
    const storagePath = path.join(dir, 'auth.json');
    writeFileSync(storagePath, '{"cookies":[],"origins":[]}', 'utf8');

    const runInspectMock = vi.fn(async () => makeInspectReport());
    const { client, close } = await connectTestMcp({
      cwd: dir,
      runInspectFn: runInspectMock,
    });

    try {
      const secretToken = 'Bearer super-secret-token-xyz';
      const result = await client.callTool({
        name: 'inspect_url',
        arguments: {
          url: 'http://127.0.0.1:4173',
          routes: ['/'],
          viewports: ['desktop'],
          mask: ['.timestamp'],
          storageState: 'auth.json',
          headers: { Authorization: secretToken, Cookie: 'session=secret-cookie' },
          timeout: 8000,
          concurrency: 3,
          out: 'inspect-out',
        },
      });

      expect(result.isError).toBeFalsy();
      expect(runInspectMock).toHaveBeenCalledTimes(1);
      expect(runInspectMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'http://127.0.0.1:4173/',
          routes: ['/'],
          mask: ['.timestamp'],
          storageState: storagePath,
          headers: { Authorization: secretToken, Cookie: 'session=secret-cookie' },
          timeoutMs: 8000,
          concurrency: 3,
        }),
      );

      const content = result.content as Array<{ type: string; text?: string }>;
      expect(content).toHaveLength(1);
      const text = content[0]?.text ?? '';
      expect(text).not.toContain('data:image/png;base64');
      expect(text).not.toContain(secretToken);
      expect(text).not.toContain('secret-cookie');

      const parsed = JSON.parse(text) as {
        ok: boolean;
        status: string;
        summary: { totalChecks: number };
        checks: Array<{
          route: string;
          viewport: string;
          status: string;
          screenshotPath: string;
          layout: unknown;
          console: unknown;
          network: unknown;
        }>;
      };
      expect(parsed.ok).toBe(true);
      expect(parsed).toMatchObject({
        out: expect.stringMatching(/^.+/),
        exitCode: parsed.ok ? 0 : 1,
        nextSteps: expect.arrayContaining([expect.any(String)]),
      });
      expect(parsed.status).toBe('pass');
      expect(parsed.summary.totalChecks).toBe(1);
      expect(parsed.checks).toHaveLength(1);
      expect(existsSync(parsed.checks[0]!.screenshotPath)).toBe(true);
    } finally {
      await close();
    }
  });

  it('runs compare_urls, writes report.html/report.json/PNGs, hides secrets, and serves images via get_visual_diff', async () => {
    const dir = createTempDir();
    const templatePath = writeViewerTemplate(dir);
    const runReviewMock = vi.fn(async () => makeReviewReport());

    const { client, close } = await connectTestMcp({
      cwd: dir,
      templatePath,
      runReviewFn: runReviewMock,
    });

    try {
      const secretHeader = 'Bearer hidden-compare-secret';
      const compareResult = await client.callTool({
        name: 'compare_urls',
        arguments: {
          baseUrl: 'http://127.0.0.1:4173',
          headUrl: 'http://127.0.0.1:4174',
          routes: ['/pricing'],
          viewports: ['mobile'],
          failOn: 'regressions',
          headers: { Authorization: secretHeader },
          out: 'compare-out',
        },
      });

      expect(compareResult.isError).toBeFalsy();
      const content = compareResult.content as Array<{ type: string; text?: string }>;
      const rawText = content[0]?.text ?? '';
      expect(rawText).not.toContain('data:image/png;base64');
      expect(rawText).not.toContain(secretHeader);

      const parsed = JSON.parse(rawText) as {
        ok: boolean;
        status: string;
        reportHtmlPath: string;
        reportJsonPath: string;
        checks: Array<{ route: string; viewport: string; visual: { images: { diff: string } } }>;
      };
      expect(parsed.ok).toBe(false);
      expect(parsed).toMatchObject({
        out: expect.stringMatching(/^.+/),
        exitCode: parsed.ok ? 0 : 1,
        nextSteps: expect.arrayContaining([expect.any(String)]),
      });
      expect(parsed.status).toBe('fail');
      expect(existsSync(parsed.reportHtmlPath)).toBe(true);
      expect(existsSync(parsed.reportJsonPath)).toBe(true);
      expect(existsSync(parsed.checks[0]!.visual.images.diff)).toBe(true);
      expect(readFileSync(parsed.reportJsonPath, 'utf8')).not.toContain(secretHeader);
      expect(readFileSync(parsed.reportHtmlPath, 'utf8')).not.toContain(secretHeader);

      const imageResult = await client.callTool({
        name: 'get_visual_diff',
        arguments: {
          route: '/pricing',
          viewport: 'mobile',
          kind: 'diff',
          out: 'compare-out',
        },
      });

      expect(imageResult.isError).toBeFalsy();
      const blocks = imageResult.content as Array<
        { type: 'image'; data: string; mimeType: string } | { type: 'text'; text: string }
      >;
      expect(blocks).toHaveLength(2);
      const imageBlock = blocks[0];
      expect(imageBlock?.type).toBe('image');
      if (imageBlock?.type === 'image') {
        expect(imageBlock.mimeType).toBe('image/png');
        const decoded = Buffer.from(imageBlock.data, 'base64');
        expect(decoded.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      }
      const metaBlock = blocks[1];
      expect(metaBlock?.type).toBe('text');
      if (metaBlock?.type === 'text') {
        const meta = JSON.parse(metaBlock.text) as {
          route: string;
          viewport: string;
          kind: string;
          width: number;
          height: number;
          bytes: number;
        };
        expect(meta.route).toBe('/pricing');
        expect(meta.viewport).toBe('mobile');
        expect(meta.kind).toBe('diff');
        expect(meta.width).toBe(6);
        expect(meta.height).toBe(5);
        expect(meta.bytes).toBeGreaterThan(24);
      }
    } finally {
      await close();
    }
  });

  it.each(['overlay', 'head', 'base', 'diff'])(
    'limits full PNG reads for %s size crops',
    async (kind) => {
      const dir = createTempDir();
      const images = path.join(dir, 'images');
      mkdirSync(images);
      const slug = buildPrimaryCheckImageSlug('/pricing', 'mobile');
      for (const name of ['base', 'head', 'diff']) {
        const png = new PNG({
          width: 6,
          height: name === (kind === 'base' ? 'head' : 'base') ? 3 : 5,
        });
        writeFileSync(path.join(images, `${slug}-${name}.png`), PNG.sync.write(png));
      }
      const { client, close } = await connectTestMcp({ cwd: dir });
      const headers = vi.mocked(readSync).mockClear();
      const reads = vi.mocked(readFileSync).mockClear();
      try {
        const result = await client.callTool({
          name: 'get_visual_diff',
          arguments: { out: dir, route: '/pricing', viewport: 'mobile', kind, region: 'size' },
        });
        expect(result.isError).toBeFalsy();
        expect(result.content).toMatchObject([
          { type: 'image', mimeType: 'image/png' },
          {
            type: 'text',
            text: expect.stringContaining('"sizeChange":[{"x":0,"y":3,"width":6,"height":2}]'),
          },
        ]);
        const paths = reads.mock.calls
          .map(([file]) => String(file))
          .filter((file) => file.endsWith('.png'));
        const full = kind === 'overlay' ? 3 : kind === 'diff' ? 1 : 2;
        expect(paths).toHaveLength(full);
        expect(new Set(paths).size).toBe(full);
        expect(headers.mock.results.map((r) => r.value)).toEqual(Array(3 - full).fill(24));
      } finally {
        reads.mockClear();
        await close();
      }
    },
  );

  it('blocks path traversal, symlink escape, and missing files in get_visual_diff', async () => {
    const dir = createTempDir();
    const outDir = path.join(dir, 'out');
    const imagesDir = path.join(outDir, 'images');
    const outsideSecret = path.join(dir, 'secret.png');
    writeFileSync(outsideSecret, makePngBuffer(2, 2));

    const runInspectMock = vi.fn(async () => makeInspectReport());
    const { client, close } = await connectTestMcp({
      cwd: dir,
      runInspectFn: runInspectMock,
    });

    try {
      await client.callTool({
        name: 'inspect_url',
        arguments: { url: 'http://127.0.0.1:4173', out: 'out' },
      });

      const traversalRoute = await client.callTool({
        name: 'get_visual_diff',
        arguments: { route: '../secret', viewport: 'desktop', kind: 'inspect', out: 'out' },
      });
      expect(traversalRoute.isError).toBe(true);
      const traversalPayload = JSON.parse(
        (traversalRoute.content as Array<{ text: string }>)[0]!.text,
      ) as { code: string; hint: string };
      expect(traversalPayload.code).toBe('INVALID_ARGS');
      expect(traversalPayload.hint.length).toBeGreaterThan(0);

      const fullAddress = await client.callTool({
        name: 'get_visual_diff',
        arguments: {
          route: 'http://127.0.0.1:4173/',
          viewport: 'desktop',
          kind: 'inspect',
          out: 'out',
        },
      });
      expect(JSON.parse((fullAddress.content as Array<{ text: string }>)[0]!.text)).toMatchObject({
        code: 'INVALID_ARGS',
        message: '"route": Use a path such as "/pricing", not a full address.',
      });

      const traversalViewport = await client.callTool({
        name: 'get_visual_diff',
        arguments: { route: '/', viewport: '../secret', kind: 'inspect', out: 'out' },
      });
      expect(traversalViewport.isError).toBe(true);

      const missingFile = await client.callTool({
        name: 'get_visual_diff',
        arguments: { route: '/missing', viewport: 'desktop', kind: 'diff', out: 'out' },
      });
      expect(missingFile.isError).toBe(true);

      symlinkSync(outsideSecret, path.join(imagesDir, 'escaped-desktop-inspect.png'));
      const symlinkEscape = await client.callTool({
        name: 'get_visual_diff',
        arguments: { route: '/escaped', viewport: 'desktop', kind: 'inspect', out: 'out' },
      });
      expect(symlinkEscape.isError).toBe(true);
      const symlinkPayload = JSON.parse(
        (symlinkEscape.content as Array<{ text: string }>)[0]!.text,
      ) as { code: string; message: string };
      expect(symlinkPayload.code).toBe('INVALID_ARGS');
      expect(symlinkPayload.message).toContain('symlink');
    } finally {
      await close();
    }
  });

  it.each([
    ['Failed to capture a page', 'timeout'],
    ['Output directory unavailable', 'out'],
  ])('offers MCP recovery for %s', async (message, field) => {
    const { client, close } = await connectTestMcp({
      cwd: createTempDir(),
      runInspectFn: async () => {
        throw new Error(message);
      },
    });
    try {
      const result = await client.callTool({
        name: 'inspect_url',
        arguments: { url: 'http://localhost' },
      });
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([{ type: 'text', text: expect.stringContaining(field) }]);
      expect(JSON.stringify(result.content)).not.toMatch(/--timeout|--json/);
    } finally {
      await close();
    }
  });

  it('returns structured error JSON with hints without crashing the MCP server', async () => {
    const dir = createTempDir();
    let mode: 'navigation' | 'browser' = 'navigation';

    const runInspectMock = vi.fn(async () => {
      if (mode === 'navigation') {
        throw new Error(
          'Failed to navigate to http://127.0.0.1:59999/: net::ERR_CONNECTION_REFUSED',
        );
      }
      throw new Error(
        'Playwright Chromium browser could not be launched: executable does not exist',
      );
    });

    const { client, close } = await connectTestMcp({
      cwd: dir,
      runInspectFn: runInspectMock,
      templatePath: writeViewerTemplate(dir),
      runReviewFn: runInspectMock,
    });

    try {
      const navResult = await client.callTool({
        name: 'inspect_url',
        arguments: { url: 'http://127.0.0.1:59999' },
      });
      expect(navResult.isError).toBe(true);
      const navErr = JSON.parse((navResult.content as Array<{ text: string }>)[0]!.text) as {
        code: string;
        message: string;
        hint: string;
      };
      expect(navErr.code).toBe('NAVIGATION_FAILED');
      expect(navErr.hint).toContain('url');
      expect(navErr.hint).not.toMatch(/base|head/);

      const comparison = await client.callTool({
        name: 'compare_urls',
        arguments: { baseUrl: 'http://localhost:4100', headUrl: 'http://localhost:4200' },
      });
      expect(comparison.isError).toBe(true);
      expect(comparison.content).toEqual([
        { type: 'text', text: expect.stringMatching(/baseUrl.*headUrl/) },
      ]);

      mode = 'browser';
      const browserResult = await client.callTool({
        name: 'inspect_url',
        arguments: { url: 'http://127.0.0.1:4173' },
      });
      expect(browserResult.isError).toBe(true);
      const browserErr = JSON.parse(
        (browserResult.content as Array<{ text: string }>)[0]!.text,
      ) as { code: string; hint: string };
      expect(browserErr.code).toBe('BROWSER_MISSING');
      expect(browserErr.hint).toMatch(/pnpm dlx playwright@\d+\.\d+\.\d+ install chromium/);

      const invalidUrlResult = await client.callTool({
        name: 'inspect_url',
        arguments: { url: 'file:///etc/passwd' },
      });
      expect(invalidUrlResult.isError).toBe(true);
      const invalidErr = JSON.parse(
        (invalidUrlResult.content as Array<{ text: string }>)[0]!.text,
      ) as { code: string };
      expect(invalidErr.code).toBe('INVALID_ARGS');
      expect(invalidErr).toMatchObject({ hint: expect.stringContaining('schema') });

      // Server remains alive after errors.
      const toolsAfterError = await client.listTools();
      expect(toolsAfterError.tools).toHaveLength(7);
    } finally {
      await close();
    }
  });

  it('runs compare_git_ref, writes report/PNGs, integrates with get_visual_diff, and surfaces SERVER_START_FAILED hints', async () => {
    const dir = createTempDir();
    const templatePath = writeViewerTemplate(dir);
    const runReviewMock = vi.fn(async () => makeReviewReport());
    let shouldFailStart = false;

    const withWorktreeMock = vi.fn(async (options, cb) => {
      if (shouldFailStart) {
        throw new ServerStartError(
          'base server exited before becoming ready',
          'Check --serve-cmd, --ready-timeout or --base-setup-cmd.',
        );
      }
      return cb({
        baseUrl: 'http://127.0.0.1:43001',
        headUrl: 'http://127.0.0.1:43002',
        baseRef: options.baseRef,
        baseCommit: 'abc123',
        worktreeDir: path.join(dir, 'fake-wt'),
      });
    });

    const { client, close } = await connectTestMcp({
      cwd: dir,
      templatePath,
      runReviewFn: runReviewMock,
      withGitWorktreeServersFn: withWorktreeMock,
    });

    try {
      const result = await client.callTool({
        name: 'compare_git_ref',
        arguments: {
          baseRef: 'main',
          serveCmd: 'pnpm dev --port {port}',
          crawl: true,
          maxRoutes: 5,
          viewports: ['mobile'],
          out: 'git-ref-out',
        },
      });

      expect(result.isError).toBeFalsy();
      expect(withWorktreeMock).toHaveBeenCalledTimes(1);
      expect(runReviewMock).toHaveBeenCalledWith(
        expect.objectContaining({
          baseUrl: 'http://127.0.0.1:43001',
          headUrl: 'http://127.0.0.1:43002',
          crawl: true,
          maxRoutes: 5,
        }),
      );

      const rawText = (result.content as Array<{ text: string }>)[0]!.text;
      expect(rawText).not.toContain('data:image/png;base64');
      const parsed = JSON.parse(rawText) as {
        ok: boolean;
        status: string;
        baseRef: string;
        reportHtmlPath: string;
        reportJsonPath: string;
        checks: Array<{ route: string; viewport: string }>;
      };
      expect(parsed.ok).toBe(false);
      expect(parsed).toMatchObject({
        out: expect.stringMatching(/^.+/),
        exitCode: parsed.ok ? 0 : 1,
        nextSteps: expect.arrayContaining([expect.any(String)]),
      });
      expect(parsed.status).toBe('fail');
      expect(parsed.baseRef).toBe('main');
      expect(existsSync(parsed.reportHtmlPath)).toBe(true);
      expect(existsSync(parsed.reportJsonPath)).toBe(true);

      const diffImage = await client.callTool({
        name: 'get_visual_diff',
        arguments: {
          route: '/pricing',
          viewport: 'mobile',
          kind: 'diff',
          out: 'git-ref-out',
        },
      });
      expect(diffImage.isError).toBeFalsy();

      shouldFailStart = true;
      const errResult = await client.callTool({
        name: 'compare_git_ref',
        arguments: {
          serveCmd: 'broken-cmd',
        },
      });
      expect(errResult.isError).toBe(true);
      const errPayload = JSON.parse((errResult.content as Array<{ text: string }>)[0]!.text) as {
        code: string;
        hint: string;
      };
      expect(errPayload.code).toBe('SERVER_START_FAILED');
      expect(errPayload.hint).toContain('serveCmd');
      expect(errPayload.hint).toContain('baseSetupCmd');
      expect(errPayload.hint).toContain('readyTimeout');
    } finally {
      await close();
    }
  });
});

it('reserves an output directory until the active MCP check finishes', async () => {
  let release: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = false;
  const inspect = vi.fn(async () => {
    if (!started) {
      started = true;
      await pending;
    }
    return makeInspectReport();
  });
  const cwd = createTempDir();
  const { client, close } = await connectTestMcp({ cwd, runInspectFn: inspect });
  const call = (out: string) =>
    client.callTool({ name: 'inspect_url', arguments: { url: 'http://localhost', out } });
  try {
    const first = call('shared');
    await vi.waitFor(() => expect(inspect).toHaveBeenCalledOnce());
    const second = await call('./shared');
    release();
    await first;
    expect(second.isError).toBe(true);
    expect(JSON.stringify(second.content)).toContain('different out');
    expect((await call('shared')).isError).toBeFalsy();
    // A folder that cannot hold the results stops the check before the browser starts.
    writeFileSync(path.join(cwd, 'taken'), 'x');
    inspect.mockClear();
    expect(JSON.stringify((await call('taken')).content)).toContain('is a file');
    expect(inspect).not.toHaveBeenCalled();
  } finally {
    release();
    await close();
  }
});

it('stops every tool before it opens a page when a result cannot get its place', async () => {
  const cwd = createTempDir();
  mkdirSync(path.join(cwd, 'out', 'report.html'), { recursive: true });
  const review = vi.fn<typeof runReview>();
  const servers = vi.fn();
  const { client, close } = await connectTestMcp({
    cwd,
    runReviewFn: review,
    withGitWorktreeServersFn: servers,
  });
  try {
    for (const [name, args] of [
      ['compare_urls', { baseUrl: 'http://localhost:1', headUrl: 'http://localhost:2' }],
      ['compare_git_ref', { baseRef: 'HEAD', serveCmd: 'npm start' }],
    ] as const) {
      const result = await client.callTool({ name, arguments: { ...args, out: 'out' } });
      expect(result.isError, name).toBe(true);
      expect(JSON.stringify(result.content), name).toContain('is a directory or a link');
    }
    expect(review).not.toHaveBeenCalled();
    expect(servers).not.toHaveBeenCalled();
  } finally {
    await close();
  }
});

it('applies failOn to the exit code of both comparison tools', async () => {
  const dir = createTempDir();
  const { summary } = makeReviewReport();
  const cases = [
    ['none', { ...summary, status: 'fail' }, 0],
    ['visual', { ...summary, status: 'warn', visualChanges: 1 }, 1],
    ['visual', { ...summary, status: 'pass', visualChanges: 0 }, 0],
    ['regressions', { ...summary, status: 'warn', visualChanges: 1 }, 0],
    ['regressions', { ...summary, status: 'fail' }, 1],
  ] as const;
  const review = vi.fn<typeof runReview>();
  const { client, close } = await connectTestMcp({
    cwd: dir,
    templatePath: writeViewerTemplate(dir),
    runReviewFn: review,
    withGitWorktreeServersFn: async (_options, callback) =>
      callback({
        baseUrl: 'http://127.0.0.1:1',
        headUrl: 'http://127.0.0.1:2',
        baseRef: 'HEAD',
        baseCommit: '0'.repeat(40),
        worktreeDir: dir,
      }),
  });
  try {
    for (const [name, args] of [
      ['compare_urls', { baseUrl: 'http://localhost:1', headUrl: 'http://localhost:2' }],
      ['compare_git_ref', { baseRef: 'HEAD', serveCmd: 'npm start' }],
    ] as const)
      for (const [failOn, result, exitCode] of cases) {
        review.mockResolvedValueOnce(makeReviewReport({ summary: result }));
        const response = await client.callTool({
          name,
          arguments: { ...args, failOn, out: 'out' },
        });
        expect(response.structuredContent, `${name} ${failOn}`).toMatchObject({
          ok: exitCode === 0,
          exitCode,
        });
      }
  } finally {
    await close();
  }
});

it('keeps the recovery hint for a damaged storage state file in every tool', () => {
  for (const tool of ['inspect_url', 'compare_urls', 'compare_git_ref'] as const) {
    const result = toMcpErrorResult(new StorageStateError('/tmp/state.json', 'is empty'), tool);
    const failure = JSON.parse(result.content[0].text) as { code: string; hint: string };
    expect(result.isError).toBe(true);
    expect(failure.code).toBe('INVALID_ARGS');
    expect(failure.hint).toMatch(/save the state/i);
    expect(failure.hint).not.toMatch(/input schema/);
  }
  // Every other invalid input still points at the tool schema.
  const other = toMcpErrorResult(new CliUsageError('Invalid viewport.'), 'inspect_url');
  expect(JSON.parse(other.content[0].text)).toMatchObject({
    hint: 'Check the inspect_url input schema and correct the reported argument.',
  });
});

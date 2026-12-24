import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CliUsageError, parseCliArgs, parseColorScheme } from './parse-args.js';

describe('parseCliArgs', () => {
  it('reads --color-scheme for inspect and compare and rejects other values', () => {
    const url = 'http://localhost:3000';
    for (const args of [
      ['inspect', url],
      ['--base', url, '--head', url],
      ['--base-ref', 'main', '--serve-cmd', 'serve {port}'],
    ]) {
      expect(parseCliArgs([...args, '--color-scheme', 'dark', '--no-config'])).toMatchObject({
        colorScheme: 'dark',
      });
      expect(parseCliArgs([...args, '--no-config'])).not.toHaveProperty('colorScheme');
      expect(() => parseCliArgs([...args, '--color-scheme', 'sepia', '--no-config'])).toThrow(
        /"--color-scheme" must be "light" or "dark"/,
      );
    }
  });

  it('shares the --color-scheme check with audit and scenario', () => {
    expect(parseColorScheme('light')).toBe('light');
    expect(parseColorScheme('dark')).toBe('dark');
    for (const value of ['sepia', 'Dark', '']) {
      expect(() => parseColorScheme(value)).toThrow(CliUsageError);
    }
  });

  it('lets the --no- form override --crawl and --scroll-page for inspect and compare', () => {
    const url = 'http://localhost:3000';
    for (const args of [
      ['inspect', url],
      ['--base', url, '--head', url],
    ]) {
      expect(parseCliArgs([...args, '--scroll-page', '--no-config'])).toMatchObject({
        scrollPage: true,
      });
      expect(
        parseCliArgs([...args, '--scroll-page', '--no-scroll-page', '--no-config']),
      ).not.toHaveProperty('scrollPage');
      expect(parseCliArgs([...args, '--crawl', '--no-crawl', '--no-config'])).not.toHaveProperty(
        'crawl',
      );
    }
  });

  it('parses required URLs and applies defaults for CI and TTY environments', () => {
    const ciParsed = parseCliArgs(
      ['--base', 'http://127.0.0.1:4173', '--head', 'http://127.0.0.1:4174'],
      { isCI: true, isTTY: true },
    );

    expect(ciParsed).toEqual({
      kind: 'run',
      baseUrl: 'http://127.0.0.1:4173/',
      headUrl: 'http://127.0.0.1:4174/',
      viewports: [
        { name: 'desktop', width: 1440, height: 900 },
        { name: 'mobile', width: 375, height: 812 },
      ],
      outDir: '.ui-review-kit',
      failOn: 'regressions',
      open: false,
      timeoutMs: 15000,
      json: false,
    });

    const localParsed = parseCliArgs(
      ['--base=http://localhost:3000', '--head=http://localhost:3001'],
      { isCI: false, isTTY: true },
    );
    expect(localParsed.kind).toBe('run');
    if (localParsed.kind === 'run') {
      expect(localParsed.open).toBe(true);
    }
  });

  it('parses routes, viewports, out, fail-on, timeout, --no-open, and --json', () => {
    const parsed = parseCliArgs(
      [
        '--base',
        'https://base.example.com',
        '--head',
        'https://head.example.com',
        '--routes',
        '/,pricing,/pricing',
        '--viewports',
        'mobile',
        '--out',
        'artifacts/review',
        '--fail-on',
        'visual',
        '--timeout',
        '25000',
        '--no-open',
        '--json',
      ],
      { isCI: false, isTTY: true },
    );

    expect(parsed).toEqual({
      kind: 'run',
      baseUrl: 'https://base.example.com/',
      headUrl: 'https://head.example.com/',
      routes: ['/', '/pricing'],
      viewports: [{ name: 'mobile', width: 375, height: 812 }],
      outDir: 'artifacts/review',
      failOn: 'visual',
      open: false,
      timeoutMs: 25000,
      json: true,
    });
  });

  it('leaves the page to the URL when no route is listed', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ui-review-kit-routes-'));
    try {
      const io = { cwd: dir, isCI: true, isTTY: false };
      const parse = (...args: string[]) =>
        parseCliArgs(args, io) as { routes?: string[]; notice?: string };
      const routesOf = (...args: string[]) => parse(...args).routes;
      const page = ['inspect', 'http://localhost/pricing'];
      const compare = (base: string, head: string) => ['--base', base, '--head', head];
      const samePage = compare('http://a/pricing', 'http://b/pricing');
      expect(routesOf(...page)).toBeUndefined();
      expect(routesOf(...compare('http://h/pr-1/', 'http://h/pr-2/'))).toBeUndefined();
      writeFileSync(path.join(dir, 'ui-review-kit.config.json'), '{"routes":["/about"]}');
      // A page in the URL wins over the list in the file, and a list on the command line over both.
      expect(routesOf(...page)).toBeUndefined();
      expect(routesOf(...samePage)).toBeUndefined();
      for (const args of [page, samePage]) {
        expect(parse(...args).notice).toMatch(/^The routes of the config file are not checked/);
        expect(parse(...args, '--routes', '/team').notice).toBeUndefined();
      }
      expect(routesOf('inspect', 'http://localhost')).toEqual(['/about']);
      expect(routesOf(...compare('http://a', 'http://b/'))).toEqual(['/about']);
      expect(routesOf(...page, '--routes', '/team')).toEqual(['/team']);
      expect(routesOf(...samePage, '--routes', '/team')).toEqual(['/team']);
      // Two paths are the folders of two previews. The routes of the file are in each of them.
      expect(routesOf(...compare('http://h/pr-1/', 'http://h/pr-2/'))).toEqual(['/about']);
      // URLs and routes that are in one file belong together.
      writeFileSync(
        path.join(dir, 'ui-review-kit.config.json'),
        '{"base":"http://a/app","head":"http://b/app","routes":["/about"]}',
      );
      expect(routesOf()).toEqual(['/about']);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it('refuses a full address where a path belongs without repeating its password', () => {
    const address = ['http://member', 'hidden-value@localhost/pricing'].join(':');
    const rule = 'Use a path such as "/pricing", not a full address.';
    expect(() => parseCliArgs(['inspect', 'http://localhost', '--routes', address])).toThrow(
      new CliUsageError(`Flag "--routes": ${rule}`),
    );
    expect(() => parseCliArgs(['--ready-path', address])).toThrow(
      new CliUsageError(`Flag "--ready-path": ${rule}`),
    );
  });

  it('handles --help and --version', () => {
    expect(parseCliArgs(['--help'])).toEqual({ kind: 'help' });
    expect(parseCliArgs(['-h'])).toEqual({ kind: 'help' });
    expect(parseCliArgs(['--version'])).toEqual({ kind: 'version' });
    expect(parseCliArgs(['-v'])).toEqual({ kind: 'version' });
  });

  it('rejects missing required flags, unsupported protocols, and invalid option values', () => {
    expect(() => parseCliArgs([])).toThrow(CliUsageError);
    expect(() => parseCliArgs(['--base', 'http://localhost:3000'])).toThrow(/--head/);
    expect(() =>
      parseCliArgs(['--base', 'file:///etc/passwd', '--head', 'http://localhost:3001']),
    ).toThrow(/Unsupported protocol/);
    expect(() =>
      parseCliArgs([
        '--base',
        'http://localhost:3000',
        '--head',
        'http://localhost:3001',
        '--viewports',
        'tablet',
      ]),
    ).toThrow(/Invalid viewport/);
    expect(() =>
      parseCliArgs([
        '--base',
        'http://localhost:3000',
        '--head',
        'http://localhost:3001',
        '--fail-on',
        'strict',
      ]),
    ).toThrow(/Invalid --fail-on/);
    expect(() =>
      parseCliArgs([
        '--base',
        'http://localhost:3000',
        '--head',
        'http://localhost:3001',
        '--timeout',
        '0',
      ]),
    ).toThrow(/Invalid --timeout/);
    expect(() =>
      parseCliArgs([
        '--base',
        'http://localhost:3000',
        '--head',
        'http://localhost:3001',
        '--unknown-flag',
      ]),
    ).toThrow(/Unknown argument/);
  });

  it('parses --crawl, --max-routes, and --base-ref worktree flags and rejects invalid combinations', () => {
    const gitRefParsed = parseCliArgs(
      [
        '--base-ref',
        'HEAD~1',
        '--serve-cmd',
        'pnpm dev --port {port}',
        '--base-setup-cmd',
        'pnpm install --prefer-offline',
        '--ready-path',
        'health',
        '--ready-timeout',
        '12000',
        '--crawl',
        '--max-routes',
        '5',
      ],
      { isCI: true, isTTY: false },
    );

    expect(gitRefParsed.kind).toBe('git-ref');
    if (gitRefParsed.kind === 'git-ref') {
      expect(gitRefParsed.baseRef).toBe('HEAD~1');
      expect(gitRefParsed.serveCmd).toBe('pnpm dev --port {port}');
      expect(gitRefParsed.baseSetupCmd).toBe('pnpm install --prefer-offline');
      expect(gitRefParsed.readyPath).toBe('/health');
      expect(gitRefParsed.readyTimeoutMs).toBe(12000);
      expect(gitRefParsed.crawl).toBe(true);
      expect(gitRefParsed.maxRoutes).toBe(5);
    }

    const inspectCrawl = parseCliArgs(
      ['inspect', 'http://127.0.0.1:4173', '--crawl', '--max-routes', '4'],
      { isCI: true, isTTY: false },
    );
    expect(inspectCrawl.kind).toBe('inspect');
    if (inspectCrawl.kind === 'inspect') {
      expect(inspectCrawl.crawl).toBe(true);
      expect(inspectCrawl.maxRoutes).toBe(4);
    }

    expect(() =>
      parseCliArgs([
        '--base-ref',
        'main',
        '--base',
        'http://127.0.0.1:4173',
        '--serve-cmd',
        'pnpm dev',
      ]),
    ).toThrow(/cannot be used together/);

    expect(() => parseCliArgs(['--base-ref', 'main'])).toThrow(/--serve-cmd/);
  });
});

it('warns once for conflicting dimensions and keeps the first viewport', () => {
  const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    expect(
      parseCliArgs([
        'inspect',
        'http://localhost',
        '--no-config',
        '--viewports',
        'tablet:768x1024,tablet:768x1024,tablet:1024x768',
      ]),
    ).toMatchObject({ viewports: [{ name: 'tablet', width: 768, height: 1024 }] });
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('tablet'));
  } finally {
    warn.mockRestore();
  }
});

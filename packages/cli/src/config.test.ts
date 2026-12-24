import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ALLOWED_CONFIG_KEYS,
  ConfigError,
  DEFAULT_CONFIG_FILENAME,
  loadConfigFile,
  readConfigColorScheme,
} from './config.js';
import { CliUsageError, parseCliArgs } from './parse-args.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'urk-config-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('config file loading and CLI merging', () => {
  it('auto-discovers ui-review-kit.config.json in cwd when no CLI flags are provided', () => {
    const dir = createTempDir();
    writeFileSync(
      path.join(dir, DEFAULT_CONFIG_FILENAME),
      JSON.stringify({
        base: 'http://127.0.0.1:4173',
        head: 'http://127.0.0.1:4174',
        routes: ['/', 'pricing', '/pricing'],
        viewports: ['mobile'],
        out: 'reports/local',
        failOn: 'visual',
        timeout: 20000,
        open: false,
      }),
      'utf8',
    );

    const parsed = parseCliArgs([], { cwd: dir, isCI: false, isTTY: true });

    expect(parsed).toEqual({
      kind: 'run',
      baseUrl: 'http://127.0.0.1:4173/',
      headUrl: 'http://127.0.0.1:4174/',
      routes: ['/', '/pricing'],
      viewports: [{ name: 'mobile', width: 375, height: 812 }],
      outDir: path.resolve(dir, 'reports/local'),
      failOn: 'visual',
      open: false,
      timeoutMs: 20000,
      json: false,
    });
  });

  it('loads custom config via --config and -c and resolves relative out from config directory', () => {
    const dir = createTempDir();
    const configDir = path.join(dir, 'configs', 'qa');
    mkdirSync(configDir, { recursive: true });
    const configPath = path.join(configDir, 'custom.json');
    writeFileSync(
      configPath,
      JSON.stringify({
        base: 'https://base.example.com',
        head: 'https://head.example.com',
        routes: ['/dashboard'],
        out: '../../artifacts/qa-report',
        markdownOut: '../../artifacts/qa-summary.md',
      }),
      'utf8',
    );

    const parsedLong = parseCliArgs(['--config', 'configs/qa/custom.json'], {
      cwd: dir,
      isCI: true,
      isTTY: false,
    });
    expect(parsedLong).toEqual({
      kind: 'run',
      baseUrl: 'https://base.example.com/',
      headUrl: 'https://head.example.com/',
      routes: ['/dashboard'],
      viewports: [
        { name: 'desktop', width: 1440, height: 900 },
        { name: 'mobile', width: 375, height: 812 },
      ],
      outDir: path.resolve(dir, 'artifacts/qa-report'),
      markdownOut: path.resolve(dir, 'artifacts/qa-summary.md'),
      failOn: 'regressions',
      open: false,
      timeoutMs: 15000,
      json: false,
    });

    const cliMarkdownOverride = parseCliArgs(
      ['-c', 'configs/qa/custom.json', '--markdown-out', 'local/summary.md'],
      { cwd: dir, isCI: true, isTTY: false },
    );
    expect(cliMarkdownOverride.kind).toBe('run');
    if (cliMarkdownOverride.kind === 'run') {
      expect(cliMarkdownOverride.markdownOut).toBe('local/summary.md');
    }

    const parsedShort = parseCliArgs(['-c', 'configs/qa/custom.json'], {
      cwd: dir,
      isCI: false,
      isTTY: true,
    });
    expect(parsedShort.kind).toBe('run');
    if (parsedShort.kind === 'run') {
      expect(parsedShort.outDir).toBe(path.resolve(dir, 'artifacts/qa-report'));
      expect(parsedShort.open).toBe(true);
    }
  });

  it('throws ConfigError when explicit --config file does not exist', () => {
    const dir = createTempDir();
    expect(() => parseCliArgs(['--config', 'missing.json'], { cwd: dir })).toThrow(ConfigError);
    expect(() => parseCliArgs(['--config', 'missing.json'], { cwd: dir })).toThrow(
      /Config file not found/,
    );
  });

  it('ignores default config file when --no-config is set and rejects combining with --config', () => {
    const dir = createTempDir();
    writeFileSync(
      path.join(dir, DEFAULT_CONFIG_FILENAME),
      JSON.stringify({
        base: 'http://127.0.0.1:4173',
        head: 'http://127.0.0.1:4174',
        routes: ['/from-config'],
        failOn: 'visual',
      }),
      'utf8',
    );

    expect(() => parseCliArgs(['--no-config'], { cwd: dir })).toThrow(CliUsageError);

    const parsed = parseCliArgs(
      ['--no-config', '--base', 'http://localhost:3000', '--head', 'http://localhost:3001'],
      { cwd: dir, isCI: false, isTTY: true },
    );
    expect(parsed.kind).toBe('run');
    if (parsed.kind === 'run') {
      expect(parsed.routes).toBeUndefined();
      expect(parsed.failOn).toBe('regressions');
      expect(parsed.outDir).toBe('.ui-review-kit');
    }

    expect(() =>
      parseCliArgs(['--config', DEFAULT_CONFIG_FILENAME, '--no-config'], { cwd: dir }),
    ).toThrow(/cannot be used together/);
  });

  it('lets CLI flags override config values including routes, viewports, failOn, open, timeout, and out', () => {
    const dir = createTempDir();
    writeFileSync(
      path.join(dir, DEFAULT_CONFIG_FILENAME),
      JSON.stringify({
        base: 'http://127.0.0.1:4173',
        head: 'http://127.0.0.1:4174',
        routes: ['/', '/about'],
        viewports: ['desktop'],
        out: 'config-out',
        failOn: 'none',
        timeout: 12000,
        open: false,
      }),
      'utf8',
    );

    const partialOverride = parseCliArgs(['--routes', '/pricing'], {
      cwd: dir,
      isCI: false,
      isTTY: true,
    });
    expect(partialOverride).toEqual({
      kind: 'run',
      baseUrl: 'http://127.0.0.1:4173/',
      headUrl: 'http://127.0.0.1:4174/',
      routes: ['/pricing'],
      viewports: [{ name: 'desktop', width: 1440, height: 900 }],
      outDir: path.resolve(dir, 'config-out'),
      failOn: 'none',
      open: false,
      timeoutMs: 12000,
      json: false,
    });

    const fullOverride = parseCliArgs(
      [
        '--routes',
        '/checkout',
        '--viewports',
        'mobile',
        '--fail-on',
        'visual',
        '--open',
        '--timeout',
        '30000',
        '--out',
        'cli-out',
      ],
      { cwd: dir, isCI: true, isTTY: false },
    );
    expect(fullOverride).toEqual({
      kind: 'run',
      baseUrl: 'http://127.0.0.1:4173/',
      headUrl: 'http://127.0.0.1:4174/',
      routes: ['/checkout'],
      viewports: [{ name: 'mobile', width: 375, height: 812 }],
      outDir: 'cli-out',
      failOn: 'visual',
      open: true,
      timeoutMs: 30000,
      json: false,
    });

    writeFileSync(
      path.join(dir, DEFAULT_CONFIG_FILENAME),
      JSON.stringify({
        base: 'http://127.0.0.1:4173',
        head: 'http://127.0.0.1:4174',
        open: true,
      }),
      'utf8',
    );
    const noOpenOverride = parseCliArgs(['--no-open'], {
      cwd: dir,
      isCI: false,
      isTTY: true,
    });
    expect(noOpenOverride.kind).toBe('run');
    if (noOpenOverride.kind === 'run') {
      expect(noOpenOverride.open).toBe(false);
    }
  });

  it('rejects invalid JSON, non-object root, unknown keys, invalid types, empty arrays, and disallowed protocols', () => {
    const dir = createTempDir();

    const writeAndLoad = (filename: string, content: string) => {
      const filePath = path.join(dir, filename);
      writeFileSync(filePath, content, 'utf8');
      return () => loadConfigFile(filePath);
    };

    expect(writeAndLoad('broken.json', '{ invalid json')).toThrow(/Invalid JSON/);
    // Some editors on Windows start a file with a byte order mark.
    expect(writeAndLoad('marked.json', '\uFEFF{"timeout":5000}')().config).toEqual({
      timeout: 5000,
    });
    expect(writeAndLoad('array.json', '[]')).toThrow(/root value must be a JSON object/);
    expect(
      writeAndLoad(
        'unknown-key.json',
        JSON.stringify({ base: 'http://localhost:3000', fail_on: 'visual' }),
      ),
    ).toThrow(/unknown option\(s\): fail_on/);
    expect(
      writeAndLoad('bad-protocol.json', JSON.stringify({ base: 'file:///etc/passwd' })),
    ).toThrow(/Unsupported protocol/);
    expect(writeAndLoad('empty-routes.json', JSON.stringify({ routes: [] }))).toThrow(
      /"routes" must not be empty/,
    );
    const address = JSON.stringify({ routes: ['/', 'http://member:hidden-value@localhost/x'] });
    expect(writeAndLoad('address-route.json', address)).toThrow(
      /"routes\[1\]": Use a path such as "\/pricing", not a full address\.$/,
    );
    expect(writeAndLoad('bad-routes-type.json', JSON.stringify({ routes: '/pricing' }))).toThrow(
      /"routes" must be a non-empty array/,
    );
    expect(writeAndLoad('empty-viewports.json', JSON.stringify({ viewports: [] }))).toThrow(
      /"viewports" must not be empty/,
    );
    expect(writeAndLoad('bad-viewport.json', JSON.stringify({ viewports: ['tablet'] }))).toThrow(
      /"viewports\[0\]": Invalid viewport "tablet"/,
    );
    expect(writeAndLoad('bad-fail-on.json', JSON.stringify({ failOn: 'strict' }))).toThrow(
      /"failOn" must be/,
    );
    expect(writeAndLoad('bad-timeout-str.json', JSON.stringify({ timeout: '15000' }))).toThrow(
      /"timeout" must be a positive integer/,
    );
    expect(writeAndLoad('bad-timeout-float.json', JSON.stringify({ timeout: 1.5 }))).toThrow(
      /"timeout" must be a positive integer/,
    );
    expect(writeAndLoad('bad-open.json', JSON.stringify({ open: 'true' }))).toThrow(
      /"open" must be a boolean/,
    );
    expect(writeAndLoad('bad-out.json', JSON.stringify({ out: '' }))).toThrow(
      /"out" must be a non-empty string/,
    );
    expect(writeAndLoad('bad-markdown-out.json', JSON.stringify({ markdownOut: '' }))).toThrow(
      /"markdownOut" must be a non-empty string/,
    );
    expect(writeAndLoad('bad-schema.json', JSON.stringify({ $schema: 123 }))).toThrow(
      /"\$schema" must be a string/,
    );
  });

  it('allows an optional string $schema key while keeping unknown key rejection intact', () => {
    const dir = createTempDir();
    writeFileSync(
      path.join(dir, DEFAULT_CONFIG_FILENAME),
      JSON.stringify({
        $schema: 'https://example.com/ui-review-kit.schema.json',
        base: 'http://127.0.0.1:4173',
        head: 'http://127.0.0.1:4174',
      }),
      'utf8',
    );

    const parsed = parseCliArgs([], { cwd: dir, isCI: true, isTTY: false });
    expect(parsed).toEqual({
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
  });

  it('keeps ui-review-kit.schema.json valid and synchronized with ALLOWED_CONFIG_KEYS', () => {
    const schemaPath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../ui-review-kit.schema.json',
    );
    const schema = JSON.parse(readFileSync(schemaPath, 'utf8')) as {
      $schema: string;
      type: string;
      additionalProperties: boolean;
      properties: Record<string, unknown>;
    };

    expect(schema.$schema).toBe('http://json-schema.org/draft-07/schema#');
    expect(schema.type).toBe('object');
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties).sort()).toEqual([...ALLOWED_CONFIG_KEYS].sort());
  });

  it('supports mask, storageState, headers, custom viewports, and concurrency in config and CLI overrides', () => {
    const dir = createTempDir();
    const configDir = path.join(dir, 'configs');
    mkdirSync(configDir, { recursive: true });
    const configStoragePath = path.join(configDir, 'auth.json');
    const cliStoragePath = path.join(dir, 'cli-auth.json');
    writeFileSync(configStoragePath, JSON.stringify({ cookies: [], origins: [] }), 'utf8');
    writeFileSync(cliStoragePath, JSON.stringify({ cookies: [], origins: [] }), 'utf8');

    writeFileSync(
      path.join(configDir, 'review.json'),
      JSON.stringify({
        base: 'http://127.0.0.1:4173',
        head: 'http://127.0.0.1:4174',
        viewports: ['desktop', '1280x800', 'tablet:768x1024'],
        mask: ['.clock', '.live-ad'],
        storageState: './auth.json',
        headers: {
          Authorization: 'Bearer config-secret',
          'x-preview-bypass': 'token-1',
        },
        concurrency: 4,
      }),
      'utf8',
    );

    const fromConfig = parseCliArgs(['--config', 'configs/review.json'], {
      cwd: dir,
      isCI: true,
      isTTY: false,
    });
    expect(fromConfig.kind).toBe('run');
    if (fromConfig.kind === 'run') {
      expect(fromConfig.viewports).toEqual([
        { name: 'desktop', width: 1440, height: 900 },
        { name: '1280x800', width: 1280, height: 800 },
        { name: 'tablet', width: 768, height: 1024 },
      ]);
      expect(fromConfig.mask).toEqual(['.clock', '.live-ad']);
      expect(fromConfig.storageState).toBe(configStoragePath);
      expect(fromConfig.headers).toEqual({
        Authorization: 'Bearer config-secret',
        'x-preview-bypass': 'token-1',
      });
      expect(fromConfig.concurrency).toBe(4);
    }

    const withCliOverrides = parseCliArgs(
      [
        '--config',
        'configs/review.json',
        '--mask',
        '.timer,.ticker',
        '--storage-state',
        'cli-auth.json',
        '--header',
        'Authorization: Bearer cli-secret',
        '--header',
        'x-extra: yes',
        '--concurrency',
        '3',
      ],
      { cwd: dir, isCI: true, isTTY: false },
    );
    expect(withCliOverrides.kind).toBe('run');
    if (withCliOverrides.kind === 'run') {
      expect(withCliOverrides.mask).toEqual(['.timer', '.ticker']);
      expect(withCliOverrides.storageState).toBe(cliStoragePath);
      expect(withCliOverrides.headers).toEqual({
        Authorization: 'Bearer cli-secret',
        'x-preview-bypass': 'token-1',
        'x-extra': 'yes',
      });
      expect(withCliOverrides.concurrency).toBe(3);
    }

    writeFileSync(
      path.join(dir, 'missing-storage.json'),
      JSON.stringify({
        base: 'http://127.0.0.1:4173',
        head: 'http://127.0.0.1:4174',
        storageState: './does-not-exist.json',
      }),
      'utf8',
    );
    expect(() => loadConfigFile(path.join(dir, 'missing-storage.json'))).toThrow(
      /Storage state file not found/,
    );
    expect(() =>
      parseCliArgs(
        [
          '--base',
          'http://127.0.0.1:4173',
          '--head',
          'http://127.0.0.1:4174',
          '--storage-state',
          'missing-cli-auth.json',
        ],
        { cwd: dir },
      ),
    ).toThrow(CliUsageError);
  });

  it('reads colorScheme from config, lets the flag override it and rejects other values', () => {
    const dir = createTempDir();
    const file = path.join(dir, DEFAULT_CONFIG_FILENAME);
    const config = { base: 'http://localhost:3000', head: 'http://localhost:3001' };
    writeFileSync(file, JSON.stringify({ ...config, colorScheme: 'dark' }));
    expect(parseCliArgs([], { cwd: dir })).toMatchObject({ colorScheme: 'dark' });
    expect(parseCliArgs(['--color-scheme', 'light'], { cwd: dir })).toMatchObject({
      colorScheme: 'light',
    });
    writeFileSync(file, JSON.stringify({ ...config, colorScheme: 'sepia' }));
    expect(() => parseCliArgs([], { cwd: dir })).toThrow(/"colorScheme" must be "light" or "dark"/);
  });

  it('reads only colorScheme for commands that ignore the rest of the config', () => {
    const dir = createTempDir();
    const file = path.join(dir, DEFAULT_CONFIG_FILENAME);
    expect(readConfigColorScheme(dir)).toBeUndefined();
    writeFileSync(file, JSON.stringify({ base: 'http://localhost:3000' }));
    expect(readConfigColorScheme(dir)).toBeUndefined();
    // Other keys stay unchecked, so a stale state path cannot stop an audit.
    writeFileSync(file, JSON.stringify({ colorScheme: 'dark', storageState: 'missing.json' }));
    expect(readConfigColorScheme(dir)).toBe('dark');
    writeFileSync(file, JSON.stringify({ colorScheme: 'sepia' }));
    expect(() => readConfigColorScheme(dir)).toThrow(/"colorScheme" must be "light" or "dark"/);
    for (const text of ['{', '[]', 'null']) {
      writeFileSync(file, text);
      expect(() => readConfigColorScheme(dir)).toThrow(ConfigError);
    }
  });

  it('supports crawl, maxRoutes, and baseRef worktree options in config and rejects baseRef + base/head conflict', () => {
    const dir = createTempDir();
    writeFileSync(
      path.join(dir, DEFAULT_CONFIG_FILENAME),
      JSON.stringify({
        baseRef: 'main',
        serveCmd: 'pnpm dev --port {port}',
        baseSetupCmd: 'pnpm install --prefer-offline',
        readyPath: '/health',
        readyTimeout: 45000,
        crawl: true,
        maxRoutes: 6,
        routes: ['/'],
      }),
      'utf8',
    );

    const parsed = parseCliArgs([], { cwd: dir, isCI: true, isTTY: false });
    expect(parsed.kind).toBe('git-ref');
    if (parsed.kind === 'git-ref') {
      expect(parsed.baseRef).toBe('main');
      expect(parsed.serveCmd).toBe('pnpm dev --port {port}');
      expect(parsed.baseSetupCmd).toBe('pnpm install --prefer-offline');
      expect(parsed.readyPath).toBe('/health');
      expect(parsed.readyTimeoutMs).toBe(45000);
      expect(parsed.crawl).toBe(true);
      expect(parsed.maxRoutes).toBe(6);
    }

    const conflictPath = path.join(dir, 'conflict.json');
    writeFileSync(
      conflictPath,
      JSON.stringify({
        base: 'http://127.0.0.1:4173',
        head: 'http://127.0.0.1:4174',
        baseRef: 'main',
      }),
      'utf8',
    );
    expect(() => loadConfigFile(conflictPath)).toThrow(ConfigError);
  });

  it('reads visualMinRegionPixels from the config file for URL and git ref comparisons', () => {
    const dir = createTempDir();
    const write = (value: unknown, extra: object = {}) =>
      writeFileSync(
        path.join(dir, 'ui-review-kit.config.json'),
        JSON.stringify({
          base: 'http://127.0.0.1:4173',
          head: 'http://127.0.0.1:4174',
          visualMinRegionPixels: value,
          ...extra,
        }),
        'utf8',
      );
    const parse = (argv: string[] = []) =>
      parseCliArgs(argv, { cwd: dir, isCI: true, isTTY: false });

    write(0);
    const disabled = parse();
    expect(disabled.kind === 'run' && disabled.visualMinRegionPixels).toBe(0);

    write(400);
    const gitRef = parse(['--base-ref', 'main', '--serve-cmd', 'pnpm dev']);
    expect(gitRef.kind === 'git-ref' && gitRef.visualMinRegionPixels).toBe(400);

    // The CLI flag overrides the file, and 0 is a valid value.
    const flag = parse(['--visual-min-region-pixels', '0']);
    expect(flag.kind === 'run' && flag.visualMinRegionPixels).toBe(0);
    for (const invalid of ['-1', '1.5', 'many']) {
      expect(() => parse(['--visual-min-region-pixels', invalid])).toThrow(
        `Invalid --visual-min-region-pixels value "${invalid}". Provide a non-negative integer.`,
      );
    }

    for (const invalid of [-1, 1.5, '100', null]) {
      write(invalid);
      expect(() => parse()).toThrow('"visualMinRegionPixels" must be a non-negative integer.');
    }
  });
});

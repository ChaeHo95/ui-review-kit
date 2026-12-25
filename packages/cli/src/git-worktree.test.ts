import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServerStartError, withGitWorktreeServers } from './git-worktree.js';
import { classifyCliError } from './json-output.js';

const tempDirs: string[] = [];
const linkType = process.platform === 'win32' ? 'junction' : 'dir';

function gitEnv(): NodeJS.ProcessEnv {
  const { GIT_DIR: _dir, GIT_INDEX_FILE: _index, ...env } = process.env;
  return {
    ...env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test User',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test User',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };
}

function runGit(args: string[], cwd: string): string {
  const result = spawnSync('git', args, {
    cwd,
    env: gitEnv(),
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  }
  return (result.stdout ?? '').trim();
}

function createTempGitRepo(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'urk-git-wt-test-'));
  tempDirs.push(dir);

  runGit(['init', '-b', 'main'], dir);

  // Tiny zero-dependency HTTP server that reads index.html from its cwd and accepts {port} or PORT.
  writeFileSync(
    path.join(dir, 'server.mjs'),
    [
      "import { readFileSync } from 'node:fs';",
      "import { createServer } from 'node:http';",
      "import path from 'node:path';",
      'const port = Number(process.argv[2] || process.env.PORT);',
      'const server = createServer((req, res) => {',
      "  const target = req.url === '/marker' ? 'marker.txt' : 'index.html';",
      "  try { const body = readFileSync(path.join(process.cwd(), target), 'utf8'); res.writeHead(200, { 'content-type': 'text/html' }); res.end(body); }",
      "  catch { res.writeHead(404); res.end('not found'); }",
      '});',
      "server.listen(port, '127.0.0.1', () => { console.log('listening on ' + port); });",
    ].join('\n'),
    'utf8',
  );
  writeFileSync(path.join(dir, 'index.html'), '<h1>Base Version</h1>', 'utf8');

  runGit(['add', '.'], dir);
  runGit(['commit', '-m', 'initial'], dir);

  // Modify working tree without committing so HEAD (main) differs from working tree.
  writeFileSync(path.join(dir, 'index.html'), '<h1>Head Working Tree</h1>', 'utf8');

  return dir;
}

function countWorktrees(repoDir: string): number {
  const output = runGit(['worktree', 'list', '--porcelain'], repoDir);
  return output.split('\n').filter((line) => line.startsWith('worktree ')).length;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      // `rmSync` fails at once on Windows while a server that was stopped still has the folder open.
      await rm(dir, { recursive: true, force: true, maxRetries: 10 });
    }
  }
});

describe('git worktree local auto-compare runner', () => {
  it('starts base worktree and head servers, runs callback, and cleans up servers and worktree', async () => {
    const repoDir = createTempGitRepo();
    let observedBaseUrl = '';
    let observedHeadUrl = '';
    let observedWorktreeDir = '';

    const result = await withGitWorktreeServers(
      {
        cwd: repoDir,
        baseRef: 'main',
        serveCmd: `"${process.execPath}" server.mjs {port}`,
        readyPath: '/',
        readyTimeoutMs: 10000,
      },
      async ({ baseUrl, headUrl, worktreeDir }) => {
        observedBaseUrl = baseUrl;
        observedHeadUrl = headUrl;
        observedWorktreeDir = worktreeDir;

        expect(existsSync(worktreeDir)).toBe(true);
        expect(countWorktrees(repoDir)).toBe(2);

        const baseHtml = await (await fetch(`${baseUrl}/`)).text();
        const headHtml = await (await fetch(`${headUrl}/`)).text();
        expect(baseHtml).toContain('Base Version');
        expect(headHtml).toContain('Head Working Tree');
        return 'ok';
      },
    );

    expect(result).toBe('ok');
    expect(existsSync(observedWorktreeDir)).toBe(false);
    expect(countWorktrees(repoDir)).toBe(1);

    await expect(fetch(`${observedBaseUrl}/`)).rejects.toThrow();
    await expect(fetch(`${observedHeadUrl}/`)).rejects.toThrow();
  });

  it('stays in its own project when a hook of a linked worktree exports a repository', async () => {
    const repoDir = createTempGitRepo();
    mkdirSync(path.join(repoDir, 'app'));
    for (const file of ['server.mjs', 'index.html'])
      copyFileSync(path.join(repoDir, file), path.join(repoDir, 'app', file));
    writeFileSync(path.join(repoDir, 'app/index.html'), '<h1>App Base</h1>');
    runGit(['add', 'app'], repoDir);
    runGit(['commit', '-m', 'app'], repoDir);
    const parent = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'urk-git-linked-')));
    tempDirs.push(parent);
    const linked = path.join(parent, 'linked');
    runGit(['worktree', 'add', '-b', 'topic', linked], repoDir);
    writeFileSync(path.join(linked, 'app/index.html'), '<h1>App Head</h1>');

    // Git exports both variables to a pre-push or pre-commit hook of a linked worktree.
    const gitDir = runGit(['rev-parse', '--absolute-git-dir'], linked);
    vi.stubEnv('GIT_DIR', gitDir);
    vi.stubEnv('GIT_INDEX_FILE', path.join(gitDir, 'index'));
    const pages = await withGitWorktreeServers(
      {
        cwd: path.join(linked, 'app'),
        baseRef: 'main',
        baseSetupCmd: 'git rm -q --cached server.mjs',
        serveCmd: `"${process.execPath}" server.mjs {port}`,
        readyTimeoutMs: 10000,
      },
      ({ baseUrl, headUrl }) =>
        Promise.all([baseUrl, headUrl].map(async (url) => (await fetch(`${url}/`)).text())),
    );
    expect(pages).toEqual(['<h1>App Base</h1>', '<h1>App Head</h1>']);
    // The setup command changed the index of the temporary worktree, not the one of the project.
    expect(runGit(['status', '--porcelain'], linked)).toBe('M app/index.html');
    expect(countWorktrees(repoDir)).toBe(2);
  });

  it('cleans up servers and worktree even when the comparison callback throws', async () => {
    const repoDir = createTempGitRepo();
    let observedBaseUrl = '';
    let observedHeadUrl = '';
    let observedWorktreeDir = '';

    await expect(
      withGitWorktreeServers(
        {
          cwd: repoDir,
          baseRef: 'main',
          serveCmd: `"${process.execPath}" server.mjs`,
          readyTimeoutMs: 10000,
        },
        async ({ baseUrl, headUrl, worktreeDir }) => {
          observedBaseUrl = baseUrl;
          observedHeadUrl = headUrl;
          observedWorktreeDir = worktreeDir;
          throw new Error('simulated comparison failure');
        },
      ),
    ).rejects.toThrow('simulated comparison failure');

    expect(existsSync(observedWorktreeDir)).toBe(false);
    expect(countWorktrees(repoDir)).toBe(1);
    await expect(fetch(`${observedBaseUrl}/`)).rejects.toThrow();
    await expect(fetch(`${observedHeadUrl}/`)).rejects.toThrow();
  });

  it('links root and package dependencies from a detached checkout with spaces', async () => {
    const root = createTempGitRepo();
    const subdir = path.join('packages', 'web app');
    const cwd = path.join(root, subdir);
    mkdirSync(cwd, { recursive: true });
    writeFileSync(path.join(cwd, 'index.html'), 'package base');
    runGit(['add', subdir], root);
    runGit(['commit', '-m', 'add package'], root);
    runGit(['checkout', '--detach', 'HEAD'], root);
    for (const dir of [root, cwd]) {
      mkdirSync(path.join(dir, 'node_modules/dep'), { recursive: true });
      writeFileSync(path.join(dir, 'node_modules/dep/index.js'), 'installed');
    }
    writeFileSync(path.join(cwd, 'index.html'), 'package head');
    await withGitWorktreeServers(
      {
        cwd,
        baseRef: 'HEAD',
        serveCmd: 'node ../../server.mjs {port}',
        readyTimeoutMs: 10000,
      },
      async ({ worktreeDir, baseUrl, headUrl }) => {
        for (const relative of ['node_modules', path.join(subdir, 'node_modules')]) {
          expect(readFileSync(path.join(worktreeDir, relative, 'dep/index.js'), 'utf8')).toBe(
            'installed',
          );
          // What the base server adds to its folder must not reach the project.
          mkdirSync(path.join(worktreeDir, relative, '.vite'));
        }
        expect(await (await fetch(baseUrl)).text()).toBe('package base');
        expect(await (await fetch(headUrl)).text()).toBe('package head');
      },
    );
    expect(countWorktrees(root)).toBe(1);
    for (const dir of [root, cwd]) {
      expect(readdirSync(path.join(dir, 'node_modules'))).toEqual(['dep']);
      expect(existsSync(path.join(dir, 'node_modules/dep/index.js'))).toBe(true);
    }
  });

  it('serves the base version of a workspace package and names one without a build', async () => {
    const root = createTempGitRepo();
    const pack = (name: string, exports: unknown, file: string) => {
      const dir = path.join(root, 'packages', name);
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      const manifest = { name: `@acme/${name}`, type: 'module', exports };
      writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest));
      writeFileSync(path.join(dir, file), `export default '${name} base'`);
      mkdirSync(path.join(root, 'node_modules/@acme'), { recursive: true });
      symlinkSync(dir, path.join(root, 'node_modules/@acme', name), linkType);
      return dir;
    };
    writeFileSync(path.join(root, '.gitignore'), 'node_modules\ndist\n*.gen.js\n');
    const ui = pack('ui', './index.js', 'index.js');
    const icons = pack('icons', { './*': './dist/*.js' }, 'dist/all.js');
    // macOS stores the parts of this name as they are given, and Git reports it composed.
    const theme = pack('\u1107\u1165', './src/index.js', 'src/index.js');
    pack('unchanged', './dist/index.js', 'dist/index.js');
    writeFileSync(path.join(icons, 'source.ts'), 'base');
    writeFileSync(path.join(theme, 'src/tokens.gen.js'), "export default 'tokens'");
    const names = ['ui', 'icons', '\u1107\u1165', 'unchanged'];
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ dependencies: Object.fromEntries(names.map((n) => [`@acme/${n}`, '*'])) }),
    );
    writeFileSync(
      path.join(root, 'app.mjs'),
      [
        "import ui from '@acme/ui';",
        "import icons from '@acme/icons/all';",
        "import theme from '@acme/\u1107\u1165';",
        "import { createServer } from 'node:http';",
        'const pnpm = process.env.pnpm_config_verify_deps_before_run;',
        'const page = JSON.stringify([ui, icons, theme, pnpm]);',
        'createServer((req, res) => res.end(page)).listen(process.env.PORT);',
      ].join('\n'),
    );
    runGit(['add', '.'], root);
    runGit(['commit', '-m', 'packages'], root);
    writeFileSync(path.join(ui, 'index.js'), "export default 'ui head'");
    writeFileSync(path.join(icons, 'dist/all.js'), "export default 'icons head'");
    writeFileSync(path.join(icons, 'new.ts'), 'untracked change');
    writeFileSync(path.join(theme, 'src/index.js'), "export default 'theme head'");
    vi.stubEnv('pnpm_config_verify_deps_before_run', undefined);

    const pages = await withGitWorktreeServers(
      { cwd: root, baseRef: 'HEAD', serveCmd: 'node app.mjs', readyTimeoutMs: 10000 },
      async ({ baseUrl, headUrl, warnings }) => {
        expect(warnings?.map((warning) => warning.normalize())).toEqual([
          'The base checkout has no build of packages/icons, packages/\ubc84, so base uses the current one and changes in it can be missing here. Build it with --base-setup-cmd.',
        ]);
        return Promise.all([baseUrl, headUrl].map(async (url) => (await fetch(url)).json()));
      },
    );

    // pnpm 11 and later would reinstall the packages of the project through the links of base.
    expect(pages).toEqual([
      ['ui base', 'icons head', '\u1107\u1165 base', 'false'],
      ['ui head', 'icons head', 'theme head', null],
    ]);
  });

  it('names a submodule that base takes from the project', async () => {
    const root = createTempGitRepo();
    const library = createTempGitRepo();
    writeFileSync(path.join(library, 'package.json'), '{"name":"library"}');
    runGit(['add', 'package.json'], library);
    runGit(['commit', '-m', 'package'], library);
    runGit(['-c', 'protocol.file.allow=always', 'submodule', 'add', library, 'library'], root);
    writeFileSync(path.join(root, 'package.json'), '{"dependencies":{"library":"*"}}');
    mkdirSync(path.join(root, 'node_modules'));
    symlinkSync(path.join(root, 'library'), path.join(root, 'node_modules/library'), linkType);
    writeFileSync(path.join(root, '.gitignore'), 'node_modules\n');
    runGit(['add', '.gitignore', 'package.json'], root);
    runGit(['commit', '-m', 'submodule'], root);
    const compare = () =>
      withGitWorktreeServers(
        { cwd: root, baseRef: 'HEAD', serveCmd: 'node server.mjs', readyTimeoutMs: 10000 },
        async ({ warnings }) => warnings,
      );
    expect(await compare()).toEqual([]);

    runGit(['checkout', '--detach', 'HEAD~1'], path.join(root, 'library'));
    writeFileSync(path.join(root, 'library/package.json'), '{"name":"library"}');
    expect(await compare()).toEqual([
      'The base checkout has no files of library, so base uses the current ones and changes in them can be missing here. Get them with --base-setup-cmd.',
    ]);
  });

  it('does not run the checkout hooks of the project in the base worktree', async () => {
    const root = createTempGitRepo();
    writeFileSync(path.join(root, '.git/hooks/post-checkout'), '#!/bin/sh\nexit 3\n', {
      mode: 0o755,
    });
    await withGitWorktreeServers(
      { cwd: root, baseRef: 'main', serveCmd: 'node server.mjs', readyTimeoutMs: 10000 },
      async ({ baseUrl }) => {
        expect(await (await fetch(baseUrl)).text()).toContain('Base Version');
      },
    );
    expect(countWorktrees(root)).toBe(1);
  });

  it('leaves a worktree of the project on a missing drive registered', async () => {
    const root = createTempGitRepo();
    const drive = mkdtempSync(path.join(os.tmpdir(), 'urk-drive-'));
    tempDirs.push(drive, drive + '-unmounted');
    runGit(['worktree', 'add', '--detach', path.join(drive, 'work')], root);
    renameSync(drive, drive + '-unmounted');

    await withGitWorktreeServers(
      { cwd: root, baseRef: 'main', serveCmd: 'node server.mjs', readyTimeoutMs: 10000 },
      // Without this file, Git refuses to remove the worktree of the comparison.
      async ({ worktreeDir }) => rmSync(path.join(worktreeDir, '.git')),
    );

    expect(countWorktrees(root)).toBe(2);
    renameSync(drive + '-unmounted', drive);
    expect(runGit(['status', '--short'], path.join(drive, 'work'))).toBe('');
  });

  it.skipIf(process.platform === 'win32')(
    'keeps the result when the temporary folder is hard to delete',
    async () => {
      const root = createTempGitRepo();
      const temp = mkdtempSync(path.join(os.tmpdir(), 'urk-temp-'));
      tempDirs.push(temp);
      vi.stubEnv('TMPDIR', temp);
      const compare = (lock: (worktreeDir: string) => void) => {
        const warnings: string[] = [];
        return withGitWorktreeServers(
          {
            cwd: root,
            baseRef: 'main',
            serveCmd: 'node server.mjs',
            readyTimeoutMs: 10000,
            warn: (message) => warnings.push(message),
          },
          async ({ worktreeDir }) => {
            // The cache of Go modules, for example, is read-only.
            mkdirSync(path.join(worktreeDir, 'cache/module'), { recursive: true });
            writeFileSync(path.join(worktreeDir, 'cache/module/file'), '');
            chmodSync(path.join(worktreeDir, 'cache/module'), 0o555);
            lock(worktreeDir);
            return 'compared';
          },
        ).then((result) => ({ result, warnings }));
      };

      expect(await compare(() => {})).toEqual({ result: 'compared', warnings: [] });
      expect(readdirSync(temp)).toEqual([]);

      // Nothing can be removed from a folder without write access.
      const blocked = await compare(() => chmodSync(temp, 0o555));
      chmodSync(temp, 0o755);
      const [left = ''] = readdirSync(temp);
      expect(blocked.result).toBe('compared');
      expect(blocked.warnings).toEqual([
        expect.stringContaining(`"${path.join(temp, left)}" could not be deleted`),
      ]);
      expect(countWorktrees(root)).toBe(1);
    },
    20000,
  );

  it('removes the worktree and signal listeners after setup fails', async () => {
    const cwd = createTempGitRepo();
    const listeners = () =>
      ['SIGINT', 'SIGTERM', 'SIGHUP', 'exit'].map((event) => process.listenerCount(event));
    const before = listeners();
    await expect(
      withGitWorktreeServers(
        {
          cwd,
          baseRef: 'HEAD',
          baseSetupCmd: `"${process.execPath}" -e "console.error('no lockfile');process.exit(7)"`,
          serveCmd: 'exit 1',
        },
        async () => {},
      ),
    ).rejects.toThrow(/Base setup command failed with exit code 7\. Output:\s+no lockfile/);
    expect(countWorktrees(cwd)).toBe(1);
    expect(listeners()).toEqual(before);
  });

  it('runs optional baseSetupCmd inside the temporary base worktree before serving', async () => {
    const repoDir = createTempGitRepo();

    await withGitWorktreeServers(
      {
        cwd: repoDir,
        baseRef: 'main',
        baseSetupCmd: `"${process.execPath}" -e "require('node:fs').writeFileSync('marker.txt', 'setup-ran')"`,
        serveCmd: `"${process.execPath}" server.mjs {port}`,
        readyPath: '/marker',
        readyTimeoutMs: 10000,
      },
      async ({ baseUrl }) => {
        const marker = await (await fetch(`${baseUrl}/marker`)).text();
        expect(marker).toBe('setup-ran');
      },
    );

    expect(countWorktrees(repoDir)).toBe(1);
  });

  it('rejects a base ref that Git would read as an option', async () => {
    const cwd = createTempGitRepo();
    const serve = vi.fn(async () => {});
    for (const baseRef of ['--orphan', '-f', ' -b main', ' '])
      await expect(
        withGitWorktreeServers({ cwd, baseRef, serveCmd: 'exit 1' }, serve),
      ).rejects.toThrow('Invalid git ref');
    expect(serve).not.toHaveBeenCalled();
    expect(countWorktrees(cwd)).toBe(1);
  });

  it('says when Git is missing or the server command is wrong', async () => {
    const cwd = createTempGitRepo();
    mkdirSync(path.join(cwd, 'node_modules'));
    const failure = (serveCmd: string) =>
      withGitWorktreeServers({ cwd, baseRef: 'main', serveCmd }, async () => undefined).catch(
        (error: unknown) => classifyCliError(error).error,
      );

    // The same command ends in the project, so other packages would not help the base server.
    expect(await failure('urk-no-such-command')).toMatchObject({
      code: 'SERVER_START_FAILED',
      hint: expect.stringContaining('also ends in your project'),
    });

    vi.stubEnv('PATH', path.join(cwd, 'node_modules'));
    expect(await failure('node server.mjs')).toMatchObject({
      code: 'SERVER_START_FAILED',
      message: expect.stringContaining('Git could not be started'),
      hint: expect.stringContaining('Install Git'),
    });
  });

  it('throws ServerStartError with hint for an invalid baseRef or crashing serveCmd and leaves zero worktrees', async () => {
    const repoDir = createTempGitRepo();

    let badRefError: unknown;
    try {
      await withGitWorktreeServers(
        {
          cwd: repoDir,
          baseRef: 'does-not-exist-ref',
          serveCmd: `"${process.execPath}" server.mjs {port}`,
          readyTimeoutMs: 10000,
        },
        async () => undefined,
      );
    } catch (error) {
      badRefError = error;
    }

    expect(badRefError).toBeInstanceOf(ServerStartError);
    const classifiedBadRef = classifyCliError(badRefError);
    expect(classifiedBadRef.exitCode).toBe(2);
    expect(classifiedBadRef.error.code).toBe('SERVER_START_FAILED');
    expect(classifiedBadRef.error.hint.length).toBeGreaterThan(0);
    expect(countWorktrees(repoDir)).toBe(1);

    const brokenBase = [
      "if(!require('node:fs').readFileSync('index.html','utf8').includes('Head'))",
      "{console.error('Cannot find module missing-dep');process.exit(1)}",
      "require('node:http').createServer((q,s)=>s.end()).listen(process.env.PORT)",
    ].join('');
    let crashError: unknown;
    try {
      await withGitWorktreeServers(
        {
          cwd: repoDir,
          baseRef: 'main',
          serveCmd: `"${process.execPath}" -e "${brokenBase}"`,
          readyTimeoutMs: 10000,
        },
        async () => undefined,
      );
    } catch (error) {
      crashError = error;
    }

    expect(crashError).toBeInstanceOf(ServerStartError);
    const classifiedCrash = classifyCliError(crashError);
    expect(classifiedCrash.exitCode).toBe(2);
    expect(classifiedCrash.error.code).toBe('SERVER_START_FAILED');
    expect(classifiedCrash.error.message).toContain('Cannot find module missing-dep');
    expect(classifiedCrash.error.hint).toContain('--base-setup-cmd');
    expect(countWorktrees(repoDir)).toBe(1);

    // A development server can start and then answer every request with an error.
    mkdirSync(path.join(repoDir, 'node_modules'));
    const failing = [
      "const base=!require('node:fs').readFileSync('index.html','utf8').includes('Head');",
      "require('node:http').createServer((q,s)=>{s.statusCode=base?500:200;s.end()}).listen(process.env.PORT)",
    ].join('');
    const timeout = withGitWorktreeServers(
      {
        cwd: repoDir,
        baseRef: 'main',
        serveCmd: `"${process.execPath}" -e "${failing}"`,
        readyTimeoutMs: 1500,
      },
      async () => undefined,
    ).catch((error: unknown) => classifyCliError(error).error);
    expect(await timeout).toMatchObject({
      message: expect.stringContaining('The last answer was HTTP 500.'),
      hint: expect.stringContaining('--base-setup-cmd'),
    });
    expect(countWorktrees(repoDir)).toBe(1);
  });
});

it('rejects a port conflict after the first readiness probe while the other server starts', async () => {
  const cwd = createTempGitRepo();
  const script = path.join(cwd, 'conflict.mjs');
  writeFileSync(
    script,
    [
      "import {existsSync,readFileSync,writeFileSync} from 'node:fs';",
      "import {createServer} from 'node:http';",
      "const head=readFileSync('index.html','utf8').includes('Head Working Tree');",
      'const port=Number(process.env.PORT);',
      "const ended=process.argv[1]+'.ended';",
      'const start=()=>createServer((req,res)=>{',
      "res.end('ready');",
      "if(head)setTimeout(()=>createServer().listen(port,'127.0.0.1'),40);",
      "}).listen(port,'127.0.0.1');",
      // Base starts a second after head has ended, however long both programs need to load.
      'const wait=()=>existsSync(ended)?setTimeout(start,1000):setTimeout(wait,20);',
      "if(head){process.on('exit',()=>writeFileSync(ended,''));start();}else wait();",
    ].join('\n'),
  );
  const listeners = () => [process.listenerCount('SIGINT'), process.listenerCount('SIGTERM')];
  const before = listeners();
  let called = false;
  await expect(
    withGitWorktreeServers(
      {
        cwd,
        baseRef: 'main',
        serveCmd: '"' + process.execPath + '" "' + script + '"',
        readyTimeoutMs: 10000,
      },
      async () => {
        called = true;
      },
    ),
  ).rejects.toThrow(/EADDRINUSE/);
  expect(called).toBe(false);
  expect(countWorktrees(cwd)).toBe(1);
  expect(listeners()).toEqual(before);
});

it('stops nested servers that ignore SIGTERM on both sides of the comparison', async () => {
  const cwd = createTempGitRepo();
  const script = path.join(cwd, 'stubborn.mjs');
  writeFileSync(
    script,
    [
      "import {createServer} from 'node:http';",
      "import {spawn} from 'node:child_process';",
      "if (process.argv[2] !== 'serve') {",
      "  spawn(process.execPath,[process.argv[1],'serve'],{stdio:'inherit'});",
      '} else {',
      "process.on('SIGTERM',()=>{});",
      'setTimeout(()=>process.exit(0),12000).unref();',
      "createServer((req,res)=>{res.end('ready');if(req.url==='/stop')process.exit(0)}).listen(Number(process.env.PORT),'127.0.0.1');",
      '}',
    ].join('\n'),
  );

  const urls: string[] = [];
  try {
    await withGitWorktreeServers(
      {
        cwd,
        baseRef: 'main',
        // Keep the POSIX shell alive until the launcher exits. cmd.exe waits by default.
        serveCmd:
          `"${process.execPath}" "${script}"` + (process.platform === 'win32' ? '' : ' & wait'),
        readyTimeoutMs: 10000,
      },
      async ({ baseUrl, headUrl }) => {
        for (const url of [baseUrl, headUrl]) {
          urls.push(url);
          expect(await (await fetch(url)).text()).toBe('ready');
        }
      },
    );
    expect(countWorktrees(cwd)).toBe(1);
    for (const url of urls)
      await expect(fetch(url, { signal: AbortSignal.timeout(1000) })).rejects.toThrow();
  } finally {
    for (const url of urls) {
      await fetch(url + '/stop', { signal: AbortSignal.timeout(500) }).catch(() => undefined);
    }
  }
});

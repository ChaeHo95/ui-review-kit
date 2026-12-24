import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { copyIgnoredFiles, installPackages } from './base-packages.js';

let root: string;
let project: string;
let base: string;

function write(file: string, content = ''): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function link(target: string, file: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  symlinkSync(target, file, process.platform === 'win32' ? 'junction' : 'dir');
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'urk-base-packages-')));
  project = path.join(root, 'project');
  base = path.join(root, 'base');
  for (const [dir, version] of [
    [project, 'head'],
    [base, 'base'],
  ] as const) {
    write(path.join(dir, 'package.json'), '{}');
    write(path.join(dir, 'packages/ui/package.json'), '{"exports":"./index.js"}');
    write(path.join(dir, 'packages/ui/index.js'), version);
  }
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

it('gives the base checkout its own packages of the workspace and shares the others', () => {
  const modules = path.join(project, 'node_modules');
  write(path.join(modules, 'react/index.js'), 'react');
  write(path.join(modules, '@scope/icons/index.js'), 'icons');
  link(path.join(project, 'packages/ui'), path.join(modules, '@acme/ui'));
  write(path.join(project, 'packages/ui/node_modules/clsx/index.js'), 'clsx');

  const { linked, shared } = installPackages(project, base, ['', 'packages/ui', 'packages/gone']);

  expect(linked).toEqual([
    path.join(base, 'node_modules'),
    path.join(base, 'packages/ui/node_modules'),
  ]);
  // No manifest names it as a dependency, so it can be an app whose build must not reach base.
  expect(shared).toEqual([]);
  const read = (file: string) => readFileSync(path.join(base, file), 'utf8');
  expect(read('node_modules/react/index.js')).toBe('react');
  expect(read('node_modules/@scope/icons/index.js')).toBe('icons');
  expect(read('node_modules/@acme/ui/index.js')).toBe('base');
  expect(read('packages/ui/node_modules/clsx/index.js')).toBe('clsx');
});

it('keeps caches and writes of the base server out of the project', () => {
  const modules = path.join(project, 'node_modules');
  write(path.join(modules, 'vite/package.json'), '{}');
  write(path.join(modules, '@scope/icons/index.js'), 'icons');
  write(path.join(modules, '.vite/deps/react.js'), 'cache');
  write(path.join(modules, '.cache/babel.json'), 'cache');
  write(path.join(modules, '.bin/vite'), 'shim');
  write(path.join(modules, '.pnpm/lock.yaml'), 'store');
  write(path.join(modules, '.modules.yaml'), 'state');

  installPackages(project, base, ['']);

  const target = path.join(base, 'node_modules');
  expect(existsSync(path.join(target, '.vite'))).toBe(false);
  expect(existsSync(path.join(target, '.cache'))).toBe(false);
  expect(readFileSync(path.join(target, '.pnpm/lock.yaml'), 'utf8')).toBe('store');
  // A package manager or a server may add, replace and delete these entries.
  for (const file of ['.bin/vite', '.modules.yaml', '.vite/deps/react.js'])
    write(path.join(target, file), 'changed');
  rmSync(path.join(target, 'vite'), { recursive: true });
  rmSync(path.join(target, '@scope'), { recursive: true });
  expect(readFileSync(path.join(modules, '.bin/vite'), 'utf8')).toBe('shim');
  expect(readFileSync(path.join(modules, '.modules.yaml'), 'utf8')).toBe('state');
  expect(readFileSync(path.join(modules, '.vite/deps/react.js'), 'utf8')).toBe('cache');
  expect(existsSync(path.join(modules, 'vite/package.json'))).toBe(true);
  expect(existsSync(path.join(modules, '@scope/icons/index.js'))).toBe(true);
});

it.skipIf(process.platform === 'win32')('keeps relative links in the folder of commands', () => {
  const modules = path.join(project, 'node_modules');
  write(path.join(modules, 'vite/bin/vite.js'), 'run');
  link('../vite/bin/vite.js', path.join(modules, '.bin/vite'));

  installPackages(project, base, ['']);

  expect(readlinkSync(path.join(base, 'node_modules/.bin/vite'))).toBe('../vite/bin/vite.js');
  expect(readFileSync(path.join(base, 'node_modules/.bin/vite'), 'utf8')).toBe('run');
});

it('gives a client that was generated into a hidden folder to the base checkout', () => {
  const modules = path.join(project, 'node_modules');
  write(path.join(modules, '@prisma/client/index.js'), 'client');
  write(path.join(modules, '.prisma/client/index.js'), 'generated');

  installPackages(project, base, ['']);

  // The base server may generate its own version.
  const generated = path.join(base, 'node_modules/.prisma/client/index.js');
  expect(readFileSync(generated, 'utf8')).toBe('generated');
  writeFileSync(generated, 'changed');
  expect(readFileSync(path.join(modules, '.prisma/client/index.js'), 'utf8')).toBe('generated');
});

it('copies what Git ignores in a package that other packages of the workspace use', () => {
  const app = '{"name":"app","dependencies":{"@acme/ui":"*","@acme/icons":"*"}}';
  write(path.join(base, 'app/package.json'), app);
  write(path.join(project, 'app/package.json'), app);
  for (const name of ['ui', 'icons'])
    for (const dir of [project, base]) {
      write(path.join(dir, `packages/${name}/package.json`), `{"name":"@acme/${name}"}`);
      write(path.join(dir, `packages/${name}/src/index.js`), dir === base ? 'base' : 'head');
    }
  const ui = path.join(project, 'packages/ui');
  write(path.join(ui, 'dist/button.js'), 'built head');
  write(path.join(ui, 'src/generated/tokens.js'), 'tokens');
  write(path.join(ui, 'coverage/index.html'), 'report');
  write(path.join(ui, '.env'), 'KEY=1');
  write(path.join(base, 'packages/ui/lib/index.js'), 'tracked in base');
  write(path.join(project, 'packages/icons/.env'), 'KEY=1');
  for (const name of ['ui', 'icons'])
    link(path.join(project, 'packages', name), path.join(project, 'node_modules/@acme', name));
  // npm also links the apps of a workspace. Base must not serve the build of head.
  link(path.join(project, 'app'), path.join(project, 'node_modules/app'));

  const { shared } = installPackages(project, base, ['', 'app', 'packages/icons', 'packages/ui']);
  expect(shared).toEqual(['packages/icons', 'packages/ui']);

  const packageDirs = ['', 'app', 'packages/icons', 'packages/ui'];
  const unbuilt = copyIgnoredFiles(project, base, { shared, packageDirs }, [
    'app/dist/',
    'packages/icons/.env',
    'packages/ui/',
    'packages/ui/.env',
    'packages/ui/coverage/',
    'packages/ui/dist/',
    'packages/ui/lib/',
    'packages/ui/node_modules/',
    'packages/ui/src/generated/',
  ]);

  // Settings are copied as well, but they are not a build.
  expect(unbuilt).toEqual(['packages/ui']);
  const read = (file: string) =>
    readFileSync(path.join(base, 'node_modules/@acme/ui', file), 'utf8');
  expect(read('dist/button.js')).toBe('built head');
  expect(read('src/generated/tokens.js')).toBe('tokens');
  expect(read('src/index.js')).toBe('base');
  expect(read('lib/index.js')).toBe('tracked in base');
  expect(read('.env')).toBe('KEY=1');
  expect(existsSync(path.join(base, 'packages/ui/coverage'))).toBe(false);
  expect(readFileSync(path.join(base, 'packages/icons/.env'), 'utf8')).toBe('KEY=1');
});

it('copies the build of a library at the root without the builds of its examples', () => {
  const example = '{"name":"example","dependencies":{"library":"link:.."}}';
  for (const dir of [project, base]) {
    write(path.join(dir, 'package.json'), '{"name":"library","main":"dist/index.js"}');
    write(path.join(dir, 'example/package.json'), example);
  }
  write(path.join(project, 'dist/index.js'), 'built head');
  write(path.join(project, 'example/dist/index.js'), 'example of head');
  link(project, path.join(project, 'example/node_modules/library'));

  const packageDirs = ['', 'example', 'packages/ui'];
  const { shared } = installPackages(project, base, packageDirs);
  const ignored = ['dist/', 'example/dist/', 'example/node_modules/'];

  expect(shared).toEqual(['']);
  expect(copyIgnoredFiles(project, base, { shared, packageDirs }, ignored)).toEqual(['']);
  const file = path.join(base, 'example/node_modules/library/dist/index.js');
  expect(readFileSync(file, 'utf8')).toBe('built head');
  expect(existsSync(path.join(base, 'example/dist'))).toBe(false);
});

it('finds a package that has moved and names one that the checkout does not have', () => {
  for (const [dir, folder] of [
    [project, 'libs/icons'],
    [base, 'packages/icons'],
  ] as const) {
    write(path.join(dir, folder, 'package.json'), '{"name":"@acme/icons"}');
    write(path.join(dir, folder, 'index.js'), dir === base ? 'base' : 'head');
  }
  write(path.join(base, 'package.json'), '{"dependencies":{"@acme/icons":"*","@acme/ui":"*"}}');
  // This is what Git leaves for a submodule.
  rmSync(path.join(base, 'packages/ui'), { recursive: true });
  mkdirSync(path.join(base, 'packages/ui'));
  link(path.join(project, 'libs/icons'), path.join(project, 'node_modules/@acme/icons'));
  link(path.join(project, 'packages/ui'), path.join(project, 'node_modules/@acme/ui'));

  const { absent } = installPackages(project, base, ['', 'packages/icons']);

  const read = (name: string) =>
    readFileSync(path.join(base, 'node_modules/@acme', name, 'index.js'), 'utf8');
  expect(read('icons')).toBe('base');
  expect(read('ui')).toBe('head');
  expect(absent).toEqual(['packages/ui']);
});

it.skipIf(process.platform === 'win32')('copies the packages of a Next.js project', () => {
  const modules = path.join(project, 'node_modules');
  write(path.join(modules, '.pnpm/next@16/node_modules/next/package.json'), '{}');
  write(path.join(modules, '.cache/swc.json'), 'cache');
  link('.pnpm/next@16/node_modules/next', path.join(modules, 'next'));
  link('../../packages/ui', path.join(modules, '@acme/ui'));

  const { linked } = installPackages(project, base, ['']);

  // Turbopack does not read files behind a link that leaves the checkout.
  expect(linked).toEqual([path.join(base, 'node_modules')]);
  expect(realpathSync(path.join(base, 'node_modules/next/package.json'))).toBe(
    path.join(base, 'node_modules/.pnpm/next@16/node_modules/next/package.json'),
  );
  expect(readFileSync(path.join(base, 'node_modules/@acme/ui/index.js'), 'utf8')).toBe('base');
  expect(existsSync(path.join(base, 'node_modules/.cache'))).toBe(false);
});

it.skipIf(process.platform === 'win32')('follows links that leave a Next.js project', () => {
  const modules = path.join(project, 'node_modules');
  // The base checkout is in another place, where the same relative link leads to nothing.
  base = path.join(root, 'temporary/folder/base');
  write(path.join(base, 'packages/ui/package.json'), '{}');
  write(path.join(base, 'packages/ui/index.js'), 'base');
  write(path.join(root, 'store/next/package.json'), '{}');
  write(path.join(root, 'shared/index.js'), 'shared');
  write(path.join(project, 'vendor/local/index.js'), 'ignored by Git');
  link('../../store/next', path.join(modules, 'next'));
  link('../../../shared', path.join(modules, '@acme/shared'));
  link('../vendor/local', path.join(modules, 'local'));
  link(path.join(project, 'packages/ui'), path.join(modules, 'ui'));

  installPackages(project, base, ['']);

  const read = (file: string) => readFileSync(path.join(base, 'node_modules', file), 'utf8');
  expect(read('next/package.json')).toBe('{}');
  expect(read('@acme/shared/index.js')).toBe('shared');
  expect(read('local/index.js')).toBe('ignored by Git');
  expect(read('ui/index.js')).toBe('base');
});

it('leaves dangling links and existing folders alone', () => {
  link(path.join(root, 'missing'), path.join(project, 'node_modules/gone'));
  write(path.join(project, 'node_modules/react/index.js'), 'react');
  write(path.join(project, 'packages/ui/node_modules/clsx/index.js'), 'clsx');
  write(path.join(base, 'packages/ui/node_modules/own/index.js'), 'tracked');

  const { linked } = installPackages(project, base, ['', 'packages/ui']);

  expect(linked).toEqual([path.join(base, 'node_modules')]);
  expect(existsSync(path.join(base, 'node_modules/react/index.js'))).toBe(true);
  expect(existsSync(path.join(base, 'packages/ui/node_modules/clsx'))).toBe(false);
});

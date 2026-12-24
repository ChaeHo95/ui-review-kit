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
import { installPackages } from './base-packages.js';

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

  const { linked, unbuilt } = installPackages(project, base, ['', 'packages/ui', 'packages/gone']);

  expect(linked).toEqual([
    path.join(base, 'node_modules'),
    path.join(base, 'packages/ui/node_modules'),
  ]);
  expect(unbuilt).toEqual([]);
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

it('copies the build of a workspace package that has none in the base checkout', () => {
  for (const dir of [project, base])
    write(
      path.join(dir, 'packages/ui/package.json'),
      '{"exports":{".":{"import":"./dist/index.js"},"./*":"./dist/*.js"}}',
    );
  write(path.join(project, 'packages/ui/dist/index.js'), 'built head');
  write(path.join(project, 'packages/ui/dist/chunk.js'), 'chunk');
  link(path.join(project, 'packages/ui'), path.join(project, 'node_modules/@acme/ui'));
  // Nothing links to the served package. Without a build, its base version must not start.
  write(path.join(base, 'app/package.json'), '{"main":"build/server.js"}');
  write(path.join(project, 'app/build/server.js'), 'head server');

  const { unbuilt } = installPackages(project, base, ['', 'app', 'packages/ui']);

  expect(unbuilt).toEqual(['packages/ui']);
  const read = (file: string) =>
    readFileSync(path.join(base, 'node_modules/@acme/ui', file), 'utf8');
  expect(read('dist/index.js')).toBe('built head');
  expect(read('dist/chunk.js')).toBe('chunk');
  expect(read('index.js')).toBe('base');
  expect(existsSync(path.join(base, 'app/build'))).toBe(false);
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

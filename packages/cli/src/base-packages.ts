import {
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
} from 'node:fs';
import path from 'node:path';

/** Folders in which a package manager stores the packages that the other entries link to. */
const PACKAGE_STORES = new Set(['.pnpm', '.store', '.bun', '.deno']);

export type InstalledPackages = {
  /** The `node_modules` folders that were created in the base checkout. */
  linked: string[];
  /** Workspace packages without a build in the base checkout. Base uses the current one. */
  unbuilt: string[];
};

/** Lists the files that a package manifest names as entry points. */
function entryFiles(value: unknown): string[] {
  if (typeof value === 'string') return value.includes('*') ? [] : [value];
  return value !== null && typeof value === 'object'
    ? Object.values(value).flatMap(entryFiles)
    : [];
}

/** Copies the build folders that only the project has, and tells whether there was one. */
function copyMissingBuild(projectDir: string, baseDir: string): boolean {
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(readFileSync(path.join(baseDir, 'package.json'), 'utf8'));
  } catch {
    return false;
  }
  const entries = entryFiles([
    manifest.main,
    manifest.module,
    manifest.browser,
    manifest.exports,
  ]).map((file) => path.normalize(file));
  const missing = entries.filter(
    (file) =>
      !file.startsWith('..') &&
      existsSync(path.join(projectDir, file)) &&
      !existsSync(path.join(baseDir, file)),
  );
  for (const name of new Set(missing.map((file) => file.split(path.sep)[0] ?? file)))
    cpSync(path.join(projectDir, name), path.join(baseDir, name), { recursive: true });
  return missing.length > 0;
}

/**
 * Gives a checkout of another commit the packages that are installed in the project. Each
 * `node_modules` folder is a real one with a link per package. The base server then keeps its caches
 * to itself, a package manager cannot change the project through it, and a package of the workspace
 * leads to its version in the base checkout.
 */
export function installPackages(
  projectRoot: string,
  baseRoot: string,
  packageDirs: string[],
): InstalledPackages {
  const linked: string[] = [];
  const workspace = new Set<string>();
  const windows = process.platform === 'win32';
  // The native call also expands the short names that Windows gives to some folders.
  const realRoot = realpathSync.native(projectRoot);
  // Turbopack does not read files behind a link that leaves the checkout.
  const copy =
    !windows &&
    packageDirs.some((dir) => existsSync(path.join(projectRoot, dir, 'node_modules/next')));

  function addPackage(source: string, target: string): void {
    let destination: string;
    try {
      destination = realpathSync.native(source);
    } catch {
      return; // The package behind this link is not installed.
    }
    const inProject = path.relative(realRoot, destination);
    const parts = inProject.split(path.sep);
    const inBase = path.join(baseRoot, inProject);
    const ofWorkspace =
      !path.isAbsolute(inProject) &&
      parts[0] !== '..' &&
      !parts.includes('node_modules') &&
      existsSync(inBase);
    if (ofWorkspace) workspace.add(parts.join('/'));
    if (!copy) symlinkSync(ofWorkspace ? inBase : source, target, windows ? 'junction' : 'dir');
  }

  for (const dir of packageDirs) {
    const source = path.join(projectRoot, dir, 'node_modules');
    const target = path.join(baseRoot, dir, 'node_modules');
    if (!existsSync(source) || !existsSync(path.dirname(target)) || existsSync(target)) continue;
    linked.push(target);
    const entries = readdirSync(source, { withFileTypes: true }).filter(
      (entry) =>
        !entry.name.startsWith('.') ||
        entry.isFile() ||
        entry.name === '.bin' ||
        PACKAGE_STORES.has(entry.name),
    );
    mkdirSync(target);
    for (const entry of entries) {
      const from = path.join(source, entry.name);
      const to = path.join(target, entry.name);
      if (copy || entry.name === '.bin')
        cpSync(from, to, {
          recursive: true,
          verbatimSymlinks: true,
          mode: constants.COPYFILE_FICLONE,
        });
      if (entry.name === '.bin') continue;
      if (entry.isFile()) copyFileSync(from, to);
      else if (entry.name.startsWith('@') && entry.isDirectory()) {
        if (!copy) mkdirSync(to);
        for (const name of readdirSync(from))
          addPackage(path.join(from, name), path.join(to, name));
      } else addPackage(from, to);
    }
  }
  const unbuilt = [...workspace]
    .sort()
    .filter((dir) => copyMissingBuild(path.join(projectRoot, dir), path.join(baseRoot, dir)));
  return { linked, unbuilt };
}

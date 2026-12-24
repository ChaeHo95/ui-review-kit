import {
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  symlinkSync,
} from 'node:fs';
import path from 'node:path';

/** Folders in which a package manager stores the packages that the other entries link to. */
const PACKAGE_STORES = new Set(['.pnpm', '.store', '.bun', '.deno']);
/** Folders with code that a tool generated for the project. Other hidden folders are caches. */
const GENERATED = new Set(['.prisma', '.zenstack']);
/** What Git ignores in a package, but nothing needs to run it. */
const NOT_NEEDED =
  /\/(?:node_modules|coverage|test-results|playwright-report|storybook-static|\.turbo|\.cache|\.next|\.vite)\/$|\.(?:log|tsbuildinfo)$/;

const COPY = { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE };

export type InstalledPackages = {
  /** The `node_modules` folders that were created in the base checkout. */
  linked: string[];
  /** The packages of the workspace that another package of it uses. */
  shared: string[];
  /** Such packages with an empty folder in the base checkout, as for a submodule. */
  absent: string[];
  /** Every folder that is a package of its own. */
  named: string[];
};

function readManifest(folder: string): Record<string, unknown> {
  try {
    const manifest: unknown = JSON.parse(readFileSync(path.join(folder, 'package.json'), 'utf8'));
    return manifest !== null && typeof manifest === 'object' ? { ...manifest } : {};
  } catch {
    return {};
  }
}

function isInside(folder: string, file: string): boolean {
  const relative = path.relative(folder, file);
  return relative.split(path.sep)[0] !== '..' && !path.isAbsolute(relative);
}

/** The innermost of the given folders that holds a file. Both are paths as Git writes them. */
export function ownerOf(file: string, folders: string[]): string | undefined {
  return folders
    .filter((folder) => folder === '' || file === folder || file.startsWith(`${folder}/`))
    .sort((a, b) => b.length - a.length)[0];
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
  const shared = new Set<string>();
  const absent = new Set<string>();
  const windows = process.platform === 'win32';
  // The native call also expands the short names that Windows gives to some folders.
  const realRoot = realpathSync.native(projectRoot);
  // Turbopack does not read files behind a link that leaves the checkout.
  const copy =
    !windows &&
    packageDirs.some((dir) => existsSync(path.join(projectRoot, dir, 'node_modules/next')));
  const manifests = packageDirs.map((dir) => readManifest(path.join(baseRoot, dir)));
  const names = new Map(manifests.map(({ name }, i) => [name, packageDirs[i]]));
  names.delete(undefined);
  // npm also links the apps of a workspace, which no other package names.
  const dependencies = new Set(
    manifests.flatMap((manifest) =>
      ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
        .map((list) => manifest[list])
        .flatMap((list) => Object.keys(list ?? {})),
    ),
  );

  /** The folder of a workspace package in the base checkout, where it can have another place. */
  function findInBase(name: string, destination: string): string | undefined {
    const parts = path.relative(realRoot, destination).split(path.sep);
    if (!isInside(realRoot, destination) || parts.includes('node_modules')) return undefined;
    // On macOS, Git composes the letters of a name that the disk can hold in parts.
    const dir = process.platform === 'darwin' ? parts.join('/').normalize() : parts.join('/');
    const found = [dir, names.get(name)].find(
      (item) => item !== undefined && existsSync(path.join(baseRoot, item, 'package.json')),
    );
    if (dependencies.has(name)) {
      if (found === dir) shared.add(dir);
      else if (found === undefined && existsSync(path.join(baseRoot, dir))) absent.add(dir);
    }
    return found === undefined ? undefined : path.join(baseRoot, found);
  }

  function addPackage(name: string, source: string, target: string): void {
    let destination: string;
    try {
      destination = realpathSync.native(source);
    } catch {
      return; // The package behind this link is not installed.
    }
    const inBase = findInBase(name, destination);
    if (!copy) {
      symlinkSync(inBase ?? source, target, windows ? 'junction' : 'dir');
      return;
    }
    let link: string;
    try {
      link = readlinkSync(source);
    } catch {
      cpSync(source, target, COPY);
      return;
    }
    // A link that leads to another place of the checkout stays as it is, as the ones of pnpm do.
    const there = path.resolve(path.dirname(target), link);
    const stays = !path.isAbsolute(link) && isInside(baseRoot, there) && existsSync(there);
    symlinkSync(stays ? link : (inBase ?? destination), target);
  }

  for (const dir of packageDirs) {
    const source = path.join(projectRoot, dir, 'node_modules');
    const target = path.join(baseRoot, dir, 'node_modules');
    if (!existsSync(source) || !existsSync(path.dirname(target)) || existsSync(target)) continue;
    linked.push(target);
    mkdirSync(target);
    // The stores come first, so that the links into them lead to something.
    const hidden = (name: string) => Number(name.startsWith('.'));
    const entries = readdirSync(source, { withFileTypes: true }).sort(
      (a, b) => hidden(b.name) - hidden(a.name),
    );
    for (const entry of entries) {
      const { name } = entry;
      const from = path.join(source, name);
      const to = path.join(target, name);
      if (entry.isFile()) copyFileSync(from, to);
      else if (name === '.bin' || GENERATED.has(name)) cpSync(from, to, COPY);
      else if (name.startsWith('.') && !PACKAGE_STORES.has(name)) continue;
      else if (name.startsWith('@') && entry.isDirectory()) {
        mkdirSync(to);
        for (const child of readdirSync(from).filter((item) => !item.startsWith('.')))
          addPackage(`${name}/${child}`, path.join(from, child), path.join(to, child));
      } else addPackage(name, from, to);
    }
  }
  return {
    linked,
    shared: [...shared].sort(),
    absent: [...absent].sort(),
    named: [...names.values()].filter((dir) => dir !== undefined),
  };
}

/**
 * Copies what Git ignores in the shared packages, such as a build, because the checkout of a commit
 * cannot have it. `ignored` holds paths as Git lists them, with a slash after a folder. Returns the
 * packages whose build comes from the project.
 */
export function copyIgnoredFiles(
  projectRoot: string,
  baseRoot: string,
  { shared, packageDirs }: { shared: string[]; packageDirs: string[] },
  ignored: string[],
): string[] {
  const unbuilt = new Set<string>();
  for (const file of ignored) {
    // An app in the folder of a shared package makes its own build.
    const dir = ownerOf(file, packageDirs);
    const target = path.join(baseRoot, file);
    if (dir === undefined || !shared.includes(dir)) continue;
    if (file === `${dir}/` || NOT_NEEDED.test(`/${file}`) || existsSync(target)) continue;
    cpSync(path.join(projectRoot, file), target, COPY);
    const { main, module, browser, exports, bin } = readManifest(path.join(baseRoot, dir));
    const name = path.basename(file);
    const isEntry = JSON.stringify([main, module, browser, exports, bin]).includes(name);
    if (isEntry || !name.startsWith('.')) unbuilt.add(dir);
  }
  return shared.filter((dir) => unbuilt.has(dir));
}

import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { SKILL_DIR, SKILL_FILES, packagedSkillDir } from './agent-files.js';
import { discard, retryBusy } from './busy-files.js';
import { DEFAULT_CONFIG_FILENAME } from './config.js';
import type { CliIo } from './index.js';

const CONFIG_TEMPLATE = {
  $schema:
    'https://raw.githubusercontent.com/chaeho95/ui-review-kit/main/packages/cli/ui-review-kit.schema.json',
  base: 'http://127.0.0.1:4173',
  head: 'http://127.0.0.1:4174',
  routes: ['/'],
  viewports: ['desktop', 'mobile'],
  out: '.ui-review-kit',
  failOn: 'regressions',
  open: false,
};

type FileResult = {
  path: string;
  action: 'created' | 'updated' | 'unchanged' | 'skipped';
  reason?: string;
};

function install(cwd: string, file: string, content: Buffer, force: boolean): FileResult {
  const target = path.join(cwd, file);
  const info = lstatSync(target, { throwIfNoEntry: false });
  if (info) {
    // A link could point outside the project, so --force does not write through it either.
    if (!info.isFile())
      return { path: file, action: 'skipped', reason: 'It is not a regular file.' };
    if (readFileSync(target).equals(content)) return { path: file, action: 'unchanged' };
    if (!force)
      return {
        path: file,
        action: 'skipped',
        reason: 'It exists with other content. Pass --force to replace it.',
      };
  }
  mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, content, { flag: 'wx' });
    retryBusy(() => renameSync(temp, target));
  } finally {
    discard(temp);
  }
  return { path: file, action: info ? 'updated' : 'created' };
}

function mcpConfig(cwd: string, version: string) {
  const entry = path.join(cwd, 'node_modules', 'ui-review-kit', 'dist', 'index.js');
  // A desktop client starts outside the project and may not see the shell PATH.
  const server = existsSync(entry)
    ? { command: process.execPath, args: [entry, 'mcp'] }
    : { command: 'pnpm', args: ['dlx', `ui-review-kit@${version}`, 'mcp'] };
  return { mcpServers: { 'ui-review-kit': server } };
}

/** Sets up a project. Without --config, --skill or --mcp it does all three. */
export function runInit(
  argv: string[],
  io: CliIo,
  version: string,
  deps: { skillDir?: string } = {},
): 0 | 2 {
  let json = argv.includes('--json');
  const fail = (error: string) => {
    if (json) io.stdout(JSON.stringify({ exitCode: 2, error }));
    else io.stderr(`Error: ${error}`);
    return 2 as const;
  };
  let values;
  try {
    const flag = { type: 'boolean' } as const;
    ({ values } = parseArgs({
      args: argv,
      options: { config: flag, skill: flag, mcp: flag, force: flag, json: flag },
    }));
  } catch {
    return fail('Use init [--config] [--skill] [--mcp] [--force] [--json].');
  }
  json = values.json ?? false;
  const all = !values.config && !values.skill && !values.mcp;
  const force = values.force ?? false;
  const cwd = io.env?.cwd ?? process.cwd();
  const files: FileResult[] = [];
  try {
    if (all || values.config)
      files.push(
        install(
          cwd,
          DEFAULT_CONFIG_FILENAME,
          Buffer.from(JSON.stringify(CONFIG_TEMPLATE, null, 2) + '\n'),
          force,
        ),
      );
    if (all || values.skill) {
      const source = packagedSkillDir(deps.skillDir);
      for (const file of SKILL_FILES)
        files.push(
          install(cwd, `${SKILL_DIR}/${file}`, readFileSync(path.join(source, file)), force),
        );
    }
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
  const mcp = all || values.mcp ? mcpConfig(cwd, version) : undefined;
  if (json) {
    io.stdout(JSON.stringify({ exitCode: 0, files, ...(mcp ? { mcp } : {}) }));
    return 0;
  }
  io.stdout(
    [
      ...files.map(
        ({ path: file, action, reason }) =>
          `${action.padEnd(9)} ${file}${reason ? `. ${reason}` : ''}`,
      ),
      ...(mcp
        ? ['Add this server to the configuration of your MCP client:', JSON.stringify(mcp, null, 2)]
        : []),
    ].join('\n'),
  );
  return 0;
}

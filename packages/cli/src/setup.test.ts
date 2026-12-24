import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MissingChromiumError } from '@ui-review-kit/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runDoctor, type DoctorCheck, type DoctorDeps } from './doctor.js';
import { formatHelp, runCli } from './index.js';
import { runInit } from './init.js';

const VERSION = '9.8.7';
const CONFIG = 'ui-review-kit.config.json';
const GUIDE = '.agents/skills/ui-review-kit/SKILL.md';
const HELPER = '.agents/skills/ui-review-kit/scripts/design-evidence.mjs';
let root: string;
let cwd: string;
let skillDir: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'setup-'));
  cwd = path.join(root, 'app');
  skillDir = path.join(root, 'package');
  mkdirSync(cwd);
  mkdirSync(path.join(skillDir, 'scripts'), { recursive: true });
  writeFileSync(path.join(skillDir, 'SKILL.md'), `This guide matches version ${VERSION}.`);
  writeFileSync(path.join(skillDir, 'scripts/design-evidence.mjs'), '// helper');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const read = (file: string) => readFileSync(path.join(cwd, file), 'utf8');
const write = (file: string, text: string) => writeFileSync(path.join(cwd, file), text);

function capture() {
  const lines: string[] = [];
  const push = (line: string) => lines.push(line);
  return { io: { stdout: push, stderr: push, env: { cwd } }, text: () => lines.join('\n') };
}
function init(...argv: string[]) {
  const { io, text } = capture();
  const code = runInit([...argv, '--json'], io, VERSION, { skillDir });
  const output = JSON.parse(text());
  const actions = Object.fromEntries(
    (output.files ?? []).map((file: { path: string; action: string }) => [file.path, file.action]),
  );
  return { code, output, actions };
}
async function doctor(deps: DoctorDeps = {}) {
  const { io, text } = capture();
  const code = await runDoctor(['--json'], io, VERSION, {
    launch: async () => ({ close: async () => {} }),
    skillDir,
    ...deps,
  });
  const output = JSON.parse(text()) as { exitCode: number; ok: boolean; checks: DoctorCheck[] };
  expect(output).toMatchObject({ exitCode: code, ok: code === 0, version: VERSION });
  const check = (name: string) => output.checks.find((item) => item.name === name);
  return { code, check, text: text() };
}

describe('init', () => {
  it('creates every file, then leaves them alone', () => {
    const first = init();
    expect(first.code).toBe(0);
    expect(first.actions).toEqual({ [CONFIG]: 'created', [GUIDE]: 'created', [HELPER]: 'created' });
    expect(read(GUIDE)).toContain(VERSION);
    expect(first.output.mcp.mcpServers['ui-review-kit']).toEqual({
      command: 'pnpm',
      args: ['dlx', `ui-review-kit@${VERSION}`, 'mcp'],
    });
    expect(Object.values(init().actions)).toEqual(['unchanged', 'unchanged', 'unchanged']);
    expect(readdirSync(cwd).sort()).toEqual(['.agents', CONFIG]);
  });

  it('keeps an edited file unless --force is set', () => {
    init();
    write(CONFIG, '{"routes":["/mine"]}');
    expect(init().actions[CONFIG]).toBe('skipped');
    expect(read(CONFIG)).toContain('/mine');
    expect(init('--force').actions).toMatchObject({ [CONFIG]: 'updated', [GUIDE]: 'unchanged' });
    expect(read(CONFIG)).not.toContain('/mine');
  });

  it('does only what the flags select', () => {
    expect(init('--mcp').actions).toEqual({});
    expect(readdirSync(cwd)).toEqual([]);
    const config = init('--config');
    expect(config.actions).toEqual({ [CONFIG]: 'created' });
    expect(config.output.mcp).toBeUndefined();
    expect(Object.keys(init('--skill').actions)).toEqual([GUIDE, HELPER]);
  });

  it('points the MCP snippet at the installed package', () => {
    const entry = path.join(cwd, 'node_modules/ui-review-kit/dist/index.js');
    mkdirSync(path.dirname(entry), { recursive: true });
    writeFileSync(entry, '');
    expect(init('--mcp').output.mcp.mcpServers['ui-review-kit']).toEqual({
      command: process.execPath,
      args: [entry, 'mcp'],
    });
  });

  it('never writes through a link', () => {
    const outside = path.join(root, 'outside.json');
    writeFileSync(outside, 'keep');
    symlinkSync(outside, path.join(cwd, CONFIG));
    expect(init('--config', '--force').actions[CONFIG]).toBe('skipped');
    expect(readFileSync(outside, 'utf8')).toBe('keep');
  });

  it('reports a wrong flag and a path that cannot be written', () => {
    expect(init('--unknown')).toMatchObject({ code: 2, output: { exitCode: 2 } });
    write('.agents', 'a file');
    expect(init('--skill').code).toBe(2);
  });
});

describe('doctor', () => {
  it('passes after init', async () => {
    init();
    const { code, check } = await doctor();
    expect(code).toBe(0);
    expect(check('config')?.message).toContain('is valid');
    expect(check('skill')?.message).toContain(VERSION);
  });

  it('warns about a missing or outdated guide', async () => {
    const missing = await doctor();
    expect(missing.code).toBe(1);
    expect(missing.check('skill')).toMatchObject({ status: 'warning' });
    expect(missing.check('config')).toMatchObject({ status: 'ok' });
    init('--skill');
    write(GUIDE, 'This guide matches version 0.1.0.');
    const old = await doctor();
    expect(old.code).toBe(1);
    expect(old.check('skill')?.message).toContain('0.1.0');
    write(GUIDE, `This guide matches version ${VERSION}. Our own notes.`);
    const edited = await doctor();
    expect(edited.code).toBe(0);
    expect(edited.check('skill')?.message).toContain('local edits');
    rmSync(path.join(cwd, GUIDE));
    mkdirSync(path.join(cwd, GUIDE));
    const unreadable = await doctor();
    expect(unreadable.code).toBe(1);
    expect(unreadable.check('skill')?.message).toContain('could not be read');
  });

  it('fails for a broken config without its content', async () => {
    init();
    write(CONFIG, '{"headers": private-fixture');
    const broken = await doctor();
    expect(broken.code).toBe(2);
    expect(broken.check('config')?.message).toContain('not valid JSON');
    expect(broken.text).not.toContain('private-fixture');
    write(CONFIG, '{"timeout": "soon"}');
    expect((await doctor()).check('config')?.message).toContain('"timeout"');
  });

  it('fails for an old Node.js version and a browser that does not start', async () => {
    init();
    const node = await doctor({ nodeVersion: '18.20.0' });
    expect(node.code).toBe(2);
    expect(node.check('node')).toMatchObject({ status: 'error' });
    const launchWith = (error: Error) => ({ launch: () => Promise.reject(error) });
    const missing = await doctor(launchWith(new MissingChromiumError(undefined)));
    expect(missing.code).toBe(2);
    expect(missing.check('chromium')?.fix).toContain('install chromium');
    const crashed = await doctor(launchWith(new Error('libnss3 private-fixture')));
    expect(crashed.check('chromium')?.message).toContain('does not start');
    expect(crashed.text).not.toContain('private-fixture');
  });

  it('prints readable text and rejects unknown flags', async () => {
    const { io, text } = capture();
    const launch = async () => ({ close: async () => {} });
    expect(await runDoctor([], io, VERSION, { launch, skillDir })).toBe(1);
    expect(text()).toMatch(/OK\s+node: Node\.js/);
    expect(text()).toMatch(/WARNING skill: Missing/);
    expect(await runCli(['doctor', '--nope'], capture().io)).toBe(2);
    expect(await runCli(['init', '--nope'], capture().io)).toBe(2);
  });
});

it('lists both commands in the help text', async () => {
  expect(formatHelp()).toMatch(/ui-review-kit doctor \[--json\]/);
  expect(formatHelp()).toMatch(/ui-review-kit init \[--config\]/);
  for (const command of ['doctor', 'init']) {
    const { io, text } = capture();
    expect(await runCli([command, '--help'], io)).toBe(0);
    expect(text()).toBe(formatHelp());
  }
});

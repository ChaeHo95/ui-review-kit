import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { MissingChromiumError, launchReviewBrowser } from '@ui-review-kit/core';
import {
  SKILL_DIR,
  SKILL_FILES,
  guideVersion,
  jsonErrorPosition,
  packagedSkillDir,
  parseJsonFile,
} from './agent-files.js';
import { ConfigError, DEFAULT_CONFIG_FILENAME, loadConfigFile } from './config.js';
import type { CliIo } from './index.js';

const MIN_NODE_MAJOR = 20;

export type DoctorCheck = {
  name: 'node' | 'chromium' | 'config' | 'skill';
  status: 'ok' | 'warning' | 'error';
  message: string;
  fix?: string;
};
export type DoctorDeps = {
  nodeVersion?: string;
  launch?: () => Promise<{ close: () => Promise<void> }>;
  skillDir?: string;
};

function checkNode(version: string): DoctorCheck {
  const ok = Number.parseInt(version, 10) >= MIN_NODE_MAJOR;
  return {
    name: 'node',
    status: ok ? 'ok' : 'error',
    message: `Node.js ${version}`,
    ...(ok ? {} : { fix: `Install Node.js ${MIN_NODE_MAJOR} or later.` }),
  };
}

// A start of the browser also finds a missing system library, which a file check cannot.
async function checkChromium(launch: NonNullable<DoctorDeps['launch']>): Promise<DoctorCheck> {
  try {
    await (await launch()).close();
    return { name: 'chromium', status: 'ok', message: 'Chromium starts.' };
  } catch (error) {
    const missing = error instanceof MissingChromiumError;
    return {
      name: 'chromium',
      status: 'error',
      message: missing ? 'Chromium is not installed.' : 'Chromium is installed but does not start.',
      fix: missing
        ? error.message
        : 'Run "ui-review-kit inspect" on a local page to read the browser error. On Linux, install the system libraries with "playwright install-deps chromium".',
    };
  }
}

function checkConfig(cwd: string): DoctorCheck {
  const file = path.join(cwd, DEFAULT_CONFIG_FILENAME);
  if (!existsSync(file))
    return {
      name: 'config',
      status: 'ok',
      message: `No ${DEFAULT_CONFIG_FILENAME}. It is optional.`,
    };
  const invalid = (message: string): DoctorCheck => ({
    name: 'config',
    status: 'error',
    message,
    fix: `Correct ${DEFAULT_CONFIG_FILENAME}, or pass --no-config to a check.`,
  });
  try {
    parseJsonFile(readFileSync(file, 'utf8'));
  } catch (error) {
    return error instanceof SyntaxError
      ? invalid(`${DEFAULT_CONFIG_FILENAME} is not valid JSON${jsonErrorPosition(error)}.`)
      : invalid(`${DEFAULT_CONFIG_FILENAME} cannot be read.`);
  }
  try {
    loadConfigFile(file);
    return { name: 'config', status: 'ok', message: `${DEFAULT_CONFIG_FILENAME} is valid.` };
  } catch (error) {
    if (error instanceof ConfigError) return invalid(error.message);
    throw error;
  }
}

function checkSkill(cwd: string, version: string, custom?: string): DoctorCheck {
  const installed = SKILL_FILES.map((file) => path.join(cwd, SKILL_DIR, file));
  const missing = SKILL_FILES.filter((_file, index) => !existsSync(installed[index] as string));
  if (missing.length)
    return {
      name: 'skill',
      status: 'warning',
      message: `Missing in ${SKILL_DIR}: ${missing.join(', ')}.`,
      fix: 'Run "ui-review-kit init --skill". Skip this if your agent uses the MCP tools alone.',
    };
  let files: Buffer[];
  try {
    files = installed.map((file) => readFileSync(file));
  } catch {
    return {
      name: 'skill',
      status: 'warning',
      message: `A file in ${SKILL_DIR} could not be read.`,
      fix: 'Check its permissions, or delete it and run "ui-review-kit init --skill".',
    };
  }
  const found = guideVersion(String(files[0]));
  if (found !== version)
    return {
      name: 'skill',
      status: 'warning',
      message: `The agent guide is for ${found ?? 'an unknown version'}. This CLI is ${version}.`,
      fix: 'Review local edits, then run "ui-review-kit init --skill --force".',
    };
  const source = packagedSkillDir(custom);
  const edited = SKILL_FILES.some(
    (file, index) => !readFileSync(path.join(source, file)).equals(files[index] as Buffer),
  );
  return {
    name: 'skill',
    status: 'ok',
    message: `The agent guide matches ${version}${edited ? ' and has local edits' : ''}.`,
  };
}

/** Checks the installation. Returns 0 without findings, 1 for warnings and 2 for errors. */
export async function runDoctor(
  argv: string[],
  io: CliIo,
  version: string,
  deps: DoctorDeps = {},
): Promise<0 | 1 | 2> {
  let json = argv.includes('--json');
  try {
    json = parseArgs({ args: argv, options: { json: { type: 'boolean' } } }).values.json ?? false;
  } catch {
    const error = 'Use doctor [--json].';
    if (json) io.stdout(JSON.stringify({ exitCode: 2, error }));
    else io.stderr(`Error: ${error}`);
    return 2;
  }
  const cwd = io.env?.cwd ?? process.cwd();
  const checks = [
    checkNode(deps.nodeVersion ?? process.versions.node),
    await checkChromium(deps.launch ?? launchReviewBrowser),
    checkConfig(cwd),
    checkSkill(cwd, version, deps.skillDir),
  ];
  const has = (status: DoctorCheck['status']) => checks.some((check) => check.status === status);
  const exitCode = has('error') ? 2 : has('warning') ? 1 : 0;
  if (json) io.stdout(JSON.stringify({ ok: exitCode === 0, exitCode, version, checks }));
  else {
    const lines = checks.flatMap(({ name, status, message, fix }) => [
      `${status.toUpperCase().padEnd(7)} ${name}: ${message}`,
      ...(fix ? [`        ${fix}`] : []),
    ]);
    io.stdout([`ui-review-kit v${version}`, ...lines].join('\n'));
  }
  return exitCode;
}

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfigFile, readConfigColorScheme } from './config.js';
import { validateMcpHeaders, validateMcpStorageState } from './mcp/inputs.js';
import { parseCliArgs } from './parse-args.js';

const SECRET = 'hidden-value';
// Built from parts, so a secret scanner does not take the address for a real one.
const withLogin = (rest: string) => ['http://member', `${SECRET}@${rest}`].join(':');
const state = JSON.stringify({ cookies: [{ name: 'sid', value: SECRET }], origins: [] });
const encoded = Buffer.from(state).toString('base64');
const urls = ['--base', 'http://localhost:3000', '--head', 'http://localhost:3001'];

const dir = mkdtempSync(path.join(tmpdir(), 'ui-review-kit-secrets-'));
afterAll(() => rmSync(dir, { recursive: true }));

function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('Expected an error');
}

describe('errors about wrong input', () => {
  it.each<[string, string[], string]>([
    [
      'an unquoted header value',
      ['--header', 'X-Token:', SECRET, ...urls],
      'Unexpected value after "--header". Put quotes around a value that contains spaces. Run with --help to see valid flags.',
    ],
    [
      'an unknown flag with a value',
      [...urls, `--headers=Authorization: Bearer ${SECRET}`],
      'Unknown argument "--headers". Run with --help to see valid flags.',
    ],
    [
      'a header in the form of curl',
      [...urls, `-HX-Token:${SECRET}`],
      'Unknown argument "-H". Run with --help to see valid flags.',
    ],
    [
      'a URL without a command',
      [withLogin('localhost:3000')],
      'A URL needs a command or a flag. Use "inspect <url>", or "--base <url>" with "--head <url>".',
    ],
    [
      'a mistyped command',
      ['inspct', 'http://localhost:3000'],
      'Unknown argument "inspct". Run with --help to see valid flags.',
    ],
    [
      'an unquoted header value of inspect',
      ['inspect', 'http://localhost', '--header', 'X-Token:', SECRET],
      '"inspect" takes one URL. Put quotes around a value that contains spaces.',
    ],
    [
      'a second URL of inspect',
      ['inspect', 'http://localhost', withLogin('localhost')],
      '"inspect" takes one URL. Put quotes around a value that contains spaces.',
    ],
    [
      'an unknown flag of inspect',
      ['inspect', 'http://localhost', `--token=${SECRET}`],
      'Unknown argument "--token" for inspect. Run with --help to see valid flags.',
    ],
    [
      'an argument of mcp',
      ['mcp', `--token=${SECRET}`],
      'Unknown argument "--token" for mcp. Run "ui-review-kit mcp" with no extra flags.',
    ],
    [
      'a header with its value in the name',
      [...urls, '--header', `Bearer ${SECRET}: X-Token`],
      'Flag "--header": The text before ":" is not a valid header name. Use "Name:Value".',
    ],
    [
      'a header value with a control character',
      [...urls, '--header', `X-Token: ${SECRET}\u0001`],
      'Flag "--header": The value contains a line break or a control character.',
    ],
    [
      'the content of a state file',
      [...urls, '--storage-state', state],
      'Flag "--storage-state" takes the path of a file, not its content.',
    ],
    [
      'the encoded content of a state file',
      ['inspect', 'http://localhost', '--storage-state', encoded],
      'Flag "--storage-state" takes the path of a file, not its content.',
    ],
    [
      'the content of a config file',
      [...urls, '--config', `{"headers":{"X-Token":"${SECRET}"}}`],
      'Flag "--config" takes the path of a file, not its content.',
    ],
  ])('do not repeat %s', (_name, argv, expected) => {
    expect(messageOf(() => parseCliArgs(argv, { cwd: dir }))).toBe(expected);
  });

  it.each([
    ['--timeout', 'Invalid --timeout value. Provide a positive integer in ms.'],
    ['--ready-timeout', 'Invalid --ready-timeout value. Provide a positive integer in ms.'],
    ['--concurrency', 'Invalid --concurrency value. Provide a positive integer.'],
    ['--max-routes', 'Invalid --max-routes value. Provide a positive integer.'],
    [
      '--visual-min-region-pixels',
      'Invalid --visual-min-region-pixels value. Provide a non-negative integer.',
    ],
    ['--fail-on', 'Invalid --fail-on mode. Allowed values are "none", "regressions", or "visual".'],
    ['--viewports', 'Invalid viewport. Use "desktop", "mobile", '],
  ])('repeat a wrong value of %s only when it is a short word or number', (flag, expected) => {
    const errorOf = (value: string) =>
      messageOf(() => parseCliArgs([...urls, flag, value], { cwd: dir }));
    for (const secret of ['s3cr3t-v4lue', 'Bearer x', 'a'.repeat(40), '1'.repeat(17)])
      expect(errorOf(secret)).toContain(expected);
    for (const slip of ['tablets', '30s', '1.5px', 'phone:390x', 'iphone-14'])
      expect(errorOf(slip)).toContain(` "${slip}".`);
  });

  it.each([
    [`http://member:${SECRET}`, 'Invalid base URL. Provide a full'],
    [`https://${SECRET}:x-oauth-basic`, 'Invalid base URL. Provide a full'],
    [`member:${SECRET}`, 'Invalid base URL. Provide a full'],
    ['http://localhost:99999/a', 'Invalid base URL "http://localhost:99999/a". Provide a full'],
    ['http://[::1]:99999', 'Invalid base URL "http://[::1]:99999". Provide a full'],
    ['file:///tmp/a.html', 'Unsupported protocol "file:" for base URL "file:///tmp/a.html".'],
    [withLogin('localhost:3000').slice('http://'.length), 'base URL "localhost:3000"'],
    [
      withLogin('localhost/a').replace(`${SECRET}@`, `x/${SECRET}#1@`),
      'base URL "http://localhost',
    ],
    [SECRET, 'Invalid base URL. Provide a full http:// or https:// URL.'],
    ['localhost:3000/pricing', 'Invalid base URL "localhost:3000/pricing". Provide a full'],
  ])('keep the password of an incomplete address out of the text', (address, expected) => {
    const message = messageOf(() =>
      parseCliArgs(['--base', address, '--head', 'http://localhost'], { cwd: dir }),
    );
    expect(message).toContain(expected);
    expect(message).not.toMatch(/hidden-value|member/);
  });

  it('do not repeat the text of a config file', () => {
    const file = path.join(dir, 'ui-review-kit.config.json');
    const errorOf = (text: string) => {
      writeFileSync(file, text);
      const message = messageOf(() => loadConfigFile(file));
      expect(message).not.toContain(SECRET);
      return message.replace(file, 'FILE');
    };
    expect(errorOf(`{\n  "headers": { "X-Token": ${SECRET} }\n}`)).toBe(
      'Invalid JSON in config file "FILE". Check for text without quotes and for a missing or extra comma.',
    );
    expect(messageOf(() => readConfigColorScheme(dir))).toContain('Invalid JSON in config file');
    expect(errorOf(`{"headers":{"X-Token":"${SECRET}"},}`)).toMatch(
      /^Invalid JSON in config file "FILE"( at line 1, column \d+)?\. Check/,
    );
    expect(errorOf(`{"headers":{"X-Token: ${SECRET}":""}}`)).toBe(
      'Invalid config file "FILE": "headers" has a key that is not a valid header name. Use the name as the key and the value as its value.',
    );
    expect(errorOf(`{"headers":{"X-Token":"${SECRET}\\n"}}`)).toBe(
      'Invalid config file "FILE": "headers.X-Token" contains a line break or a control character.',
    );
    expect(errorOf(JSON.stringify({ storageState: state }))).toBe(
      'Invalid config file "FILE": "storageState" takes the path of a file, not its content.',
    );
    expect(errorOf(JSON.stringify({ [`Authorization: Bearer ${SECRET}`]: '' }))).toMatch(
      /unknown option\(s\): 1 key that is not an option name\. Allowed options are: /,
    );
    expect(
      errorOf(JSON.stringify({ [`X-Token: ${SECRET}`]: '', fail_on: '', [`a ${SECRET}`]: '' })),
    ).toMatch(/unknown option\(s\): fail_on, 2 keys that are not option names\. /);
    expect(errorOf(JSON.stringify({ base: `http://member:${SECRET}` }))).toBe(
      'Invalid config file "FILE": Invalid base URL. Provide a full http:// or https:// URL.',
    );
  });

  it('do not repeat the inputs of an MCP tool', () => {
    expect(messageOf(() => validateMcpHeaders({ [`X-Token: ${SECRET}`]: '' }))).toBe(
      '"headers" has a key that is not a valid header name. Use the name as the key and the value as its value.',
    );
    expect(messageOf(() => validateMcpHeaders({ 'X-Token': `${SECRET}\r\n` }))).toBe(
      '"headers.X-Token" contains a line break or a control character.',
    );
    for (const content of [state, encoded])
      expect(messageOf(() => validateMcpStorageState(content, dir))).toBe(
        '"storageState" takes the path of a file, not its content.',
      );
  });

  it('still name a path that does not exist', () => {
    expect(messageOf(() => validateMcpStorageState('auth/state.json', dir))).toBe(
      `Storage state file not found: "${path.join(dir, 'auth/state.json')}".`,
    );
  });
});

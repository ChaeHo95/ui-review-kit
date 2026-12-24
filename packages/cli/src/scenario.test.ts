import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { runReview } from '@ui-review-kit/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './index.js';

const TOKEN = 'private-fixture-token';
let cwd: string;
beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), 'scenario-'));
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

async function run(roles: unknown[], variables: Record<string, string> = {}) {
  writeFileSync(
    path.join(cwd, 'plan.json'),
    JSON.stringify({ base: 'http://127.0.0.1:1', head: 'http://127.0.0.1:2', roles }),
  );
  // Stands in for the browser run. The role fails after the options were recorded.
  const review = vi.fn<typeof runReview>(async () => {
    throw new Error(`stopped ${TOKEN}`);
  });
  // `pnpm run check` also runs before a build, when no packaged template exists.
  const template = path.join(cwd, 'viewer-template.html');
  writeFileSync(template, '<html><head></head><body></body></html>');
  const lines: string[] = [];
  const code = await runCli(['scenario', 'plan.json', '--out', 'runs'], {
    stdout: (line) => lines.push(line),
    stderr: (line) => lines.push(line),
    env: { cwd, variables },
    templatePath: template,
    runReviewFn: review,
  });
  const text = lines.join('\n');
  expect(text).not.toContain(TOKEN);
  return { code, output: JSON.parse(text), review };
}

describe('scenario headerEnv', () => {
  const role = { name: 'member', headerEnv: { Authorization: 'MEMBER_TOKEN' } };

  it('passes the value to the browser run of that role only', async () => {
    const { review } = await run([{ name: 'guest' }, role], { MEMBER_TOKEN: `Bearer ${TOKEN}` });
    expect(review).toHaveBeenCalledTimes(2);
    expect(review.mock.calls[0]?.[0]).not.toHaveProperty('headers');
    expect(review.mock.calls[1]?.[0].headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
  });

  it.each([
    [{}, /MEMBER_TOKEN.*not set or is empty/],
    [{ MEMBER_TOKEN: '  ' }, /MEMBER_TOKEN.*not set or is empty/],
    [{ MEMBER_TOKEN: `${TOKEN}\nX: 1` }, /MEMBER_TOKEN.*character/],
  ])('stops the role before the browser starts: %j', async (variables, expected) => {
    const { code, output, review } = await run([role, { name: 'guest' }], variables);
    expect(code).toBe(2);
    expect(output.results[0]).toMatchObject({ role: 'member', exitCode: 2 });
    expect(output.results[0].error).toMatch(expected);
    // The other role still runs.
    expect(review).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ headers: { Authorization: TOKEN } }, /unknown field.*headerEnv/],
    [{ headerEnv: { 'Bad Name': 'A' } }, /roles\[0\]\.headerEnv: /],
    [{ headerEnv: { [`${TOKEN} x`]: 'A' } }, /roles\[0\]\.headerEnv: /],
    [{ headerEnv: { Authorization: `Bearer ${TOKEN}` } }, /roles\[0\]\.headerEnv: /],
    [{ headerEnv: { Authorization: 5 } }, /roles\[0\]\.headerEnv: /],
    [{ headerEnv: { 'X-A': 'A', 'x-a': 'B' } }, /roles\[0\]\.headerEnv: .*unique/],
  ])('rejects the plan: %j', async (fields, expected) => {
    const { code, output, review } = await run([{ name: 'member', ...fields }]);
    expect(code).toBe(2);
    expect(output.error).toMatch(expected);
    expect(review).not.toHaveBeenCalled();
  });
});

describe('scenario index.html', () => {
  it('is written next to the role folders and replaced by the next run', async () => {
    const index = path.join(cwd, 'runs/index.html');
    expect((await run([{ name: 'guest' }])).output.indexHtmlPath).toBe(index);
    expect((await run([{ name: 'member' }])).output.indexHtmlPath).toBe(index);
    const html = readFileSync(index, 'utf8');
    expect(html).toContain('member');
    expect(html).not.toContain('guest');
    expect(html).not.toContain(TOKEN);
  });

  it('never replaces a page of another tool', async () => {
    mkdirSync(path.join(cwd, 'runs'));
    const index = path.join(cwd, 'runs/index.html');
    writeFileSync(index, '<h1>My app</h1>');
    const { output } = await run([{ name: 'guest' }]);
    expect(output.indexHtmlPath).toBeUndefined();
    expect(output.indexWarning).toMatch(/another index\.html/);
    expect(readFileSync(index, 'utf8')).toBe('<h1>My app</h1>');
  });

  it('is not written for a plan that cannot run', async () => {
    await run([]);
    expect(existsSync(path.join(cwd, 'runs'))).toBe(false);
  });
});

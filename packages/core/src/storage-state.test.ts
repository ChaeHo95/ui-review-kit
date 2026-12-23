import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, expect, it } from 'vitest';
import {
  assertStorageState,
  expiredCookieWarning,
  readStorageState,
  runInspect,
  runReview,
  StorageStateError,
  type ParsedStorageState,
  type StorageStateCookie,
} from './index.js';

const dir = mkdtempSync(path.join(tmpdir(), 'urk-state-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it('stops before the browser starts when the storage state is not a saved state', async () => {
  const listProblem = 'is not a saved browser state with "cookies" and "origins" lists';
  const cases: [string, string, string][] = [
    ['empty.json', '', 'is empty'],
    ['cut.json', '{"cookies":[{"name":"sid","value":"private-fixture"', 'is not valid JSON'],
    ['list.json', '[]', listProblem],
    ['shape.json', '{"cookies":"private-fixture"}', listProblem],
  ];
  for (const [name, content, problem] of cases) {
    const storageState = path.join(dir, name);
    writeFileSync(storageState, content);
    for (const run of [
      () => runInspect({ url: 'http://127.0.0.1:9', storageState }),
      () =>
        runReview({ baseUrl: 'http://127.0.0.1:9', headUrl: 'http://127.0.0.1:9', storageState }),
    ]) {
      const error = await run().then(
        () => undefined,
        (reason: unknown) => reason,
      );
      expect(error).toBeInstanceOf(StorageStateError);
      expect((error as Error).message).toContain(storageState);
      expect((error as StorageStateError).problem).toBe(problem);
      expect((error as Error).message).not.toContain('private-fixture');
    }
  }
});

it('names a missing file as unreadable and keeps the message format', () => {
  const missing = path.join(dir, 'missing.json');
  let error: unknown;
  try {
    assertStorageState(missing);
  } catch (reason) {
    error = reason;
  }
  expect((error as StorageStateError).problem).toBe('could not be read');
  expect((error as Error).message).toBe(
    `Storage state file "${missing}" could not be read. Save the signed-in state again with Playwright's storageState() and pass that file.`,
  );
  expect(() => assertStorageState(undefined)).not.toThrow();
});

const NOW = 1_800_000_000;
// A saved file also holds a name and a value for each cookie. The check must ignore them.
const state = (cookies: StorageStateCookie[]): ParsedStorageState => ({
  cookies: cookies.map((cookie) => ({ name: 'sid', value: 'private-fixture', ...cookie })),
});
const app = 'http://app.example.test/workspace';

it('warns about an expired cookie that applies to the target without naming it', () => {
  const warning = expiredCookieWarning(
    state([{ domain: 'app.example.test', path: '/', expires: NOW - 60 }]),
    [app],
    NOW,
  );
  expect(warning).toBe(
    'Storage state has 1 expired cookie for the target site. Sign in again and save the state with Playwright storageState() if the page appears signed out.',
  );
  expect(warning).not.toMatch(/sid|private-fixture|example/);
  expect(
    expiredCookieWarning(
      state([
        { domain: 'app.example.test', path: '/', expires: NOW - 60 },
        { domain: '.example.test', path: '/workspace', expires: NOW },
      ]),
      [app],
      NOW,
    ),
  ).toMatch(/^Storage state has 2 expired cookies for the target site\./);
});

it('ignores session cookies, future cookies and cookies for another site, path or scheme', () => {
  for (const cookie of [
    { domain: 'app.example.test', path: '/', expires: -1 },
    { domain: 'app.example.test', path: '/', expires: 0 },
    { domain: 'app.example.test', path: '/' },
    { domain: 'app.example.test', path: '/', expires: NOW + 60 },
    { domain: '.other.test', path: '/', expires: NOW - 60 },
    { domain: 'app.example.test', path: '/other', expires: NOW - 60 },
    { domain: 'app.example.test', path: '/work', expires: NOW - 60 },
    { domain: 'app.example.test', path: '/', expires: NOW - 60, secure: true },
    { path: '/', expires: NOW - 60 },
  ]) {
    expect(expiredCookieWarning(state([cookie]), [app], NOW)).toBeUndefined();
  }
  expect(expiredCookieWarning(undefined, [app], NOW)).toBeUndefined();
});

it('matches a leading-dot domain on the host and its subdomains only', () => {
  const dotted = state([{ domain: '.Example.test', path: '/', expires: NOW - 1 }]);
  expect(expiredCookieWarning(dotted, ['http://example.test/'], NOW)).toBeDefined();
  expect(expiredCookieWarning(dotted, ['http://app.example.test/a'], NOW)).toBeDefined();
  expect(expiredCookieWarning(dotted, ['http://notexample.test/'], NOW)).toBeUndefined();
  const exact = state([{ domain: 'example.test', path: '/', expires: NOW - 1 }]);
  expect(expiredCookieWarning(exact, ['http://app.example.test/'], NOW)).toBeUndefined();
  const secure = state([{ domain: 'example.test', path: '/', expires: NOW - 1, secure: true }]);
  expect(expiredCookieWarning(secure, ['https://example.test/'], NOW)).toBeDefined();
});

it('counts a cookie once when both builds match it', () => {
  const both = state([{ domain: '127.0.0.1', path: '/', expires: NOW - 1 }]);
  expect(
    expiredCookieWarning(both, ['http://127.0.0.1:4173/a', 'http://127.0.0.1:4174/a'], NOW),
  ).toMatch(/has 1 expired cookie for/);
});

it('reads the cookie fields from a saved file and drops names and values', () => {
  const file = path.join(dir, 'expired.json');
  writeFileSync(
    file,
    JSON.stringify({
      cookies: [{ name: 'sid', value: 'private-fixture', domain: 'a.test', path: '/', expires: 5 }],
      origins: [],
    }),
  );
  expect(readStorageState(file)).toEqual({
    cookies: [{ domain: 'a.test', path: '/', expires: 5 }],
  });
});

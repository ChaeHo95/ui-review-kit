import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, expect, it } from 'vitest';
import {
  assertStorageState,
  expiredCookieWarning,
  otherAddressWarning,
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
  origins: [],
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
  // Chromium sends a secure cookie over plain HTTP to this computer, so it counts there.
  const local = state([{ domain: 'localhost', path: '/', expires: NOW - 1, secure: true }]);
  expect(expiredCookieWarning(local, ['http://localhost:3000/'], NOW)).toBeDefined();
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
    origins: [],
  });
});

/** Reads a file with these cookies and stored items, as a run does. */
function saved(cookies: object[], storage: Record<string, Record<string, string>> = {}) {
  const file = path.join(dir, 'saved.json');
  const origins = Object.entries(storage).map(([origin, items]) => ({
    origin,
    localStorage: Object.entries(items).map(([name, value]) => ({ name, value })),
  }));
  writeFileSync(file, JSON.stringify({ cookies, origins }));
  return readStorageState(file);
}
const cookieFor = (domain: string) => ({
  name: 'sid',
  value: 'private-fixture',
  domain,
  path: '/',
});
const token = { access_token: 'private-fixture' };
const dev = 'http://127.0.0.1:3000';
const page = 'http://127.0.0.1:54321/workspace';

const TOKEN_ELSEWHERE =
  'Storage state has a sign-in token in localStorage for another port or name of this host. localStorage belongs to one address, so the page can appear signed out. Check servers at the addresses where you signed in.';
const NOTHING_HERE =
  'Storage state has no cookie or localStorage for this address, so the page can appear signed out. Sign in at the host that the check opens and save the state again. localhost and 127.0.0.1 are different hosts.';

it('warns about a token that was saved at another port or name of the same host', () => {
  for (const [origin, target] of [
    [dev, page],
    ['http://localhost:3000', page],
    [dev, 'http://localhost:3000/'],
    ['http://[::1]:3000', page],
    ['https://app.test', 'https://app.test:8443/'],
    ['http://app.test', 'https://app.test/'],
  ] as const)
    expect(otherAddressWarning(saved([], { [origin]: token }), target)).toBe(TOKEN_ELSEWHERE);
  // A cookie of the host does not replace the token that the app reads.
  expect(otherAddressWarning(saved([cookieFor('127.0.0.1')], { [dev]: token }), page)).toBe(
    TOKEN_ELSEWHERE,
  );
});

it('knows a token by its name, as a JWT and as a field of a stored object', () => {
  // Built from its parts, because a secret scanner reports a whole token in the source.
  const jwt = ['{"alg":"HS256"}', '{"sub":"private-fixture"}', 'signature']
    .map((part) => Buffer.from(part).toString('base64url'))
    .join('.');
  const cookie = cookieFor('127.0.0.1');
  const tokens: Record<string, string>[] = [
    { accessToken: 'private-fixture' },
    { 'sb-project-auth-token': '{"access_token": "private-fixture"}' },
    { session: jwt },
    { user: JSON.stringify({ name: 'Ada', token: 'private-fixture' }) },
    {
      'persist:root': JSON.stringify({ auth: JSON.stringify({ accessToken: 'private-fixture' }) }),
    },
    { '@@auth0spajs@@::app': JSON.stringify({ body: { id_token: jwt } }) },
  ];
  for (const items of tokens)
    expect(otherAddressWarning(saved([cookie], { [dev]: items }), page)).toBe(TOKEN_ELSEWHERE);
  // An app that signs in with a cookie also stores items such as these.
  const others: Record<string, string>[] = [
    { theme: 'dark' },
    { 'nextauth.message': '{"event":"session","data":{"trigger":"getSession"}}' },
    { csrfToken: 'private-fixture' },
    { form: '{"xsrf-token":"private-fixture"}' },
    { token_expires_at: '2026-12-25T00:00:00Z' },
    { token: '' },
    { user: JSON.stringify({ name: 'Ada', token: null }) },
    { note: 'The word token in a text' },
  ];
  for (const items of others)
    expect(otherAddressWarning(saved([cookie], { [dev]: items }), page)).toBeUndefined();
});

it('warns when nothing in the state belongs to the address', () => {
  for (const [state, target] of [
    // The start message of a dev server names localhost, and a check often opens 127.0.0.1.
    [saved([cookieFor('localhost')]), page],
    [saved([cookieFor('localhost')], { 'http://localhost:3000': { theme: 'dark' } }), page],
    [saved([cookieFor('pr-1.app.test')]), 'https://pr-2.app.test/'],
    [saved([], { 'https://app.test': token }), page],
    // The window was closed before the sign-in, or the app keeps its session in IndexedDB.
    [saved([]), page],
  ] as const)
    expect(otherAddressWarning(state, target)).toBe(NOTHING_HERE);
});

it('accepts a state that belongs to the address, and none', () => {
  const { origin } = new URL(page);
  for (const [state, target] of [
    [saved([cookieFor('127.0.0.1')]), page],
    [saved([], { [origin]: token }), page],
    [saved([], { [origin]: token, [dev]: token }), page],
    [saved([], { [origin]: { session: 'private-fixture' }, [dev]: token }), page],
    // An expired cookie has a warning of its own.
    [saved([{ ...cookieFor('127.0.0.1'), expires: 1 }]), page],
    // Chromium sends a secure cookie to its own host over plain HTTP if that is this computer.
    [saved([{ ...cookieFor('127.0.0.1'), secure: true }]), page],
    [saved([{ ...cookieFor('127.0.0.1'), path: '/api' }]), page],
    // A sign-in service keeps its own token, and the app has a cookie.
    [saved([cookieFor('.app.test')], { 'https://login.app.test': token }), 'https://www.app.test/'],
    [undefined, page],
  ] as const)
    expect(otherAddressWarning(state, target)).toBeUndefined();
});

it('keeps every part of the file out of the result and of the warning', () => {
  const state = saved([cookieFor('localhost')], { 'http://localhost:3000': token });
  expect(state).toEqual({
    cookies: [{ domain: 'localhost', path: '/' }],
    origins: [{ origin: 'http://localhost:3000', hasToken: true }],
  });
  expect(otherAddressWarning(state, page)).not.toMatch(/private-fixture|access_token|sid|3000/);
  // A damaged entry is ignored, as a damaged cookie is.
  const file = path.join(dir, 'odd.json');
  const origins = [null, 5, {}, { origin: 'no url' }, { origin: dev, localStorage: 'x' }];
  writeFileSync(file, JSON.stringify({ cookies: [], origins }));
  expect(readStorageState(file).origins).toEqual([{ origin: dev, hasToken: false }]);
});

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadScenarioPlan } from './scenario-plan.js';

const SECRET = 'private-fixture';
const urls = { base: 'http://127.0.0.1:1', head: 'http://127.0.0.1:2' };
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'scenario-plan-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function load(content: unknown) {
  const file = path.join(dir, `${SECRET}.json`);
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  return loadScenarioPlan(file);
}

function messageOf(result: ReturnType<typeof loadScenarioPlan>) {
  if (result.ok) throw new Error('Expected the plan to be rejected');
  const text = `${result.failure.message} ${result.failure.hint}`;
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain(dir);
  return result.failure.message;
}

describe('loadScenarioPlan', () => {
  it('returns a plan with lists for routes and viewports', () => {
    const result = load({ ...urls, route: '/a', roles: [{ name: 'guest' }] });
    expect(result).toMatchObject({ ok: true, plan: { routes: ['/a'], viewports: ['desktop'] } });
  });

  it('accepts a byte order mark at the start of the file', () => {
    const plan = JSON.stringify({ ...urls, roles: [{ name: 'guest' }] });
    expect(load(`\uFEFF${plan}`).ok).toBe(true);
  });

  it('says whether the file is missing or cannot be read', () => {
    expect(messageOf(loadScenarioPlan(path.join(dir, 'missing.json')))).toMatch(/does not exist/);
    mkdirSync(path.join(dir, 'folder'));
    expect(messageOf(loadScenarioPlan(path.join(dir, 'folder')))).toMatch(
      /cannot be read \(EISDIR\)/,
    );
  });

  it.each([
    [`{\n  "roles": [{ "value": "${SECRET}" }],\n  "base" 1\n}`, /not valid JSON.*line 3/],
    [`{"value": ${SECRET}}`, /not valid JSON/],
    ['', /not valid JSON/],
  ])('reports a syntax error without the source text: %j', (source, expected) => {
    expect(messageOf(load(source))).toMatch(expected);
  });

  it.each([
    [{ expectedStatus: 302 }, /roles\[1\]\.expectedStatus: .*200 to 299 or 400 to 599/],
    [{ headers: { Authorization: SECRET } }, /roles\[1\]: has an unknown field.*storageState/],
    [{ name: `Bad ${SECRET}` }, /roles\[1\]\.name: /],
    [{ name: 'guest' }, /roles: .*unique/],
    [{ steps: [{ action: 'fill', selector: '#a', value: 5 }] }, /roles\[1\]\.steps\[0\]\.value: /],
    [
      { steps: [{ action: 'fill', selector: '#a', value: SECRET.repeat(40) }] },
      /roles\[1\]\.steps\[0\]\.value: .*512/,
    ],
    [{ steps: [{ action: SECRET, selector: '#a' }] }, /roles\[1\]\.steps\[0\]\.action: .*visible/],
    [{ steps: [{ action: 'press', key: `${SECRET} x` }] }, /roles\[1\]\.steps\[0\]\.key: /],
    [
      { steps: [{ action: 'click', selector: '#a', [SECRET]: 1 }] },
      /roles\[1\]\.steps\[0\]: has an unknown field/,
    ],
  ])('names the field of a role that breaks a rule: %j', (role, expected) => {
    expect(
      messageOf(load({ ...urls, roles: [{ name: 'guest' }, { name: 'member', ...role }] })),
    ).toMatch(expected);
  });

  it.each([
    [{ base: `http://user:${SECRET}@127.0.0.1` }, /base: .*without a user name/],
    [{ head: SECRET }, /format\. head: [^;]*http[^;]*$/],
    [{ route: '//x' }, /route: .*start with one/],
    [{ routes: ['/a', '/a'] }, /routes: .*unique/],
    [{ routes: ['/a', SECRET] }, /routes\[1\]: /],
    [{ viewport: 'wide' }, /viewport: /],
    [{ viewports: ['a:100x100', 'a:200x200'] }, /viewports: .*unique/],
    [{ route: '/a', routes: ['/a'] }, /plan: .*not both/],
    [{ viewport: 'mobile', viewports: ['mobile'] }, /plan: .*not both/],
    [{ roles: [] }, /roles: /],
    [{ [SECRET]: 1 }, /plan: has an unknown field/],
  ])('names the plan field that breaks a rule: %j', (fields, expected) => {
    expect(messageOf(load({ ...urls, roles: [{ name: 'guest' }], ...fields }))).toMatch(expected);
  });

  it('limits the list of problems', () => {
    expect(messageOf(load({}))).toMatch(/base: .*head: .*roles: /);
    const roles = Array.from({ length: 6 }, (_, i) => ({ name: `BAD${i}` }));
    expect(messageOf(load({ ...urls, roles }))).toMatch(/3 more/);
    expect(messageOf(load('[]'))).toMatch(/plan: /);
  });
});

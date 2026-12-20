import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { collectEvidence } from './design-evidence.mjs';
import ts from 'typescript';

test('connects changed files to token definitions and imported JSX without exposing source values', (t) => {
  const root = mkdtempSync(path.resolve('node_modules/.design-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root });
  const write = (name, text) => writeFileSync(path.join(root, name), text);
  git('init', '-q');
  mkdirSync(path.join(root, 'shared'));
  write('theme.css', ':root { --accent: #abcdef; }\n.dark { --accent: #123456; }');
  write('shared/Button.tsx', 'export function Button(){return null}');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '-qm', 'fixture');
  write(
    'page style.css',
    '/* var(--skip) */ .btn--active:hover {content: "var(--skip)"}\n.a{color:var(--accent);background:var(--missing)}',
  );
  git('add', 'page style.css');
  write(
    'Page.tsx',
    "import { Button as Action } from './shared/Button';\nconst message='<Skip />';\nexport const App=()=> <Action />;",
  );
  const result = collectEvidence(root, 'HEAD', ts);
  assert.deepEqual(result.tokens, [
    { name: '--accent', definitions: ['theme.css:1', 'theme.css:2'], uses: ['page style.css:2'] },
    { name: '--missing', definitions: [], uses: ['page style.css:2'] },
  ]);
  assert.deepEqual(result.components, [
    {
      name: 'Action',
      imported: 'Button',
      source: './shared/Button',
      at: 'Page.tsx:1',
      uses: ['Page.tsx:3'],
    },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /abcdef|Skip|--skip/);
  assert.match(collectEvidence(root, 'HEAD', null).unverified.join(' '), /TypeScript/);
  write(
    'Other.jsx',
    "import * as UI from './shared';\nexport const Demo=()=> <UI.Badge />;\nimport('./lazy');",
  );
  const extra = collectEvidence(root, 'HEAD', ts);
  assert.equal(extra.components.find((item) => item.name === 'UI.Badge')?.imported, '*');
  assert.ok(extra.unverified.includes('Other.jsx:3 dynamic import'));
  rmSync(path.join(root, 'Other.jsx'));
  write('theme.css', ':root { --accent: red; }');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '-qm', 'change');
  assert.equal(collectEvidence(root, 'HEAD', ts).tokens.length, 0);
  assert.equal(collectEvidence(root, 'HEAD~1', ts).components.length, 1);
});

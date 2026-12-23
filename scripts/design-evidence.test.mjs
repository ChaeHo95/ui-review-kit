import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { collectEvidence, loadParser } from './design-evidence.mjs';
import ts from 'typescript';

function fixture(t) {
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
  return { root, write, git };
}

test('connects changed files to token definitions and imported JSX without exposing source values', (t) => {
  const { root, write, git } = fixture(t);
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

test('counts only JSX references bound to the import', (t) => {
  const { root, write } = fixture(t);
  write(
    'Panel.tsx',
    [
      "import { Button as Action } from './ui';",
      "import * as UI from './kit';",
      'function Panel({Action}) { return <Action/> }',
      'const nested = (UI) => <UI.Badge/>;',
      'function Local(){ const Action=Other;return <Action/> }',
      'const shared = <><Action/><UI.Badge/></>;',
    ].join('\n'),
  );
  const result = collectEvidence(root, 'HEAD', ts);
  assert.deepEqual(
    result.components.map((c) => [c.name, c.uses]),
    [
      ['Action', ['Panel.tsx:6']],
      ['UI.Badge', ['Panel.tsx:6']],
    ],
  );
  assert.equal(result.unverified.length, 3);
});

test('recognizes CSS functions regardless of case and preserves token case', (t) => {
  const { root, write } = fixture(t);
  write('Card.css', '.card { color: VAR(\n --Brand, VaR(--brand)); background: myvar(--skip); }');
  const { tokens } = collectEvidence(root, 'HEAD', ts);
  assert.deepEqual(
    tokens.map((token) => [token.name, token.uses]),
    [
      ['--Brand', ['Card.css:1']],
      ['--brand', ['Card.css:2']],
    ],
  );
});

test('prints evidence through a linked package directory', (t) => {
  const { root, write } = fixture(t);
  const link = path.join(root, 'linked-scripts');
  symlinkSync(path.resolve('scripts'), link, 'junction');
  write('changed.css', 'p { color: var(--accent); }');
  const output = execFileSync(process.execPath, [path.join(link, 'design-evidence.mjs'), 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.ok(output.trim(), 'Expected JSON from the linked entry point');
  assert.deepEqual(JSON.parse(output).tokens[0].uses, ['changed.css:1']);
});

test('links static JSX ids to rendered tokens and reports uncertain matches', async (t) => {
  const { root, write, git } = fixture(t);
  write(
    'Controls.tsx',
    'import { Button as Save } from \'./ui\';\nexport const a=<Save id="save"/>;\nexport const b=<button id="cancel"/>;',
  );
  git('add', 'Controls.tsx');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '-qm', 'controls');
  const rules = ['save', 'cancel', 'absent'].map((id) => ({
    id,
    source: './ui',
    imported: 'Button',
    token: '--accent',
    property: 'color',
  }));
  const evidence = collectEvidence(root, 'HEAD', ts, rules);
  assert.deepEqual(
    evidence.elements.map((e) => [e.id, e.at]),
    [
      ['save', 'Controls.tsx:2'],
      ['cancel', 'Controls.tsx:3'],
    ],
  );
});

test('respects JSX id overrides and literal expressions', (t) => {
  const { root, write, git } = fixture(t);
  write(
    'Buttons.tsx',
    `import {Button} from './ui';
 const a=<Button id="old" {...props}/>;
 const b=<Button {...props} id={'save'}/>;
 const c=<Button id="other" id={dynamic}/>;
 const d=<Button id="prior" id="last"/>;`,
  );
  git('add', 'Buttons.tsx');
  const rules = ['old', 'other', 'save', 'prior', 'last'].map((id) => ({ id }));
  assert.deepEqual(
    collectEvidence(root, 'HEAD', ts, rules).elements.map((e) => e.id),
    ['save', 'last'],
  );
});

test('follows aliases across unchanged CSS with cycles and nested fallbacks', (t) => {
  const { root, write, git } = fixture(t);
  write(
    'aliases.css',
    ':root {\n --action: var(--primary, var(--accent));\n --primary: var(--action);\n --unused: var(--other);\n}',
  );
  git('add', 'aliases.css');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '-qm', 'aliases');
  write('Card.css', '.card { color:var(--action) }');
  const { tokens } = collectEvidence(root, 'HEAD', ts);
  assert.deepEqual(tokens.map((t) => t.name).sort(), ['--accent', '--action', '--primary']);
  assert.deepEqual(tokens.find((t) => t.name === '--accent').definitions, [
    'theme.css:1',
    'theme.css:2',
  ]);
  assert.deepEqual(tokens.find((t) => t.name === '--primary').uses, ['aliases.css:2']);
});

test('ignores condition probes and keeps complete non-ASCII token names', (t) => {
  const { root, write } = fixture(t);
  write('Card.css', '@supports (--probe: 0) { .card { --brand색: red; color: var(--brand색); } }');
  assert.deepEqual(collectEvidence(root, 'HEAD', ts).tokens, [
    { name: '--brand색', definitions: ['Card.css:1'], uses: ['Card.css:1'] },
  ]);
});

test('traces changed token definitions to downstream uses without unrelated siblings', (t) => {
  const { root, write, git } = fixture(t);
  write(
    'shared/aliases.css',
    [
      ':root { --action: var(--accent, var(--neutral));',
      '--button: var(--action); --unrelated: var(--neutral); }',
      '.card { color:var(--button); }',
    ].join('\n'),
  );
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '-qm', 'aliases');
  write('theme.css', ':root { --accent: blue; }');
  const { tokens } = collectEvidence(root, 'HEAD', ts);
  assert.deepEqual(tokens.map((t) => t.name).sort(), [
    '--accent',
    '--action',
    '--button',
    '--neutral',
  ]);
  assert.deepEqual(tokens.find((t) => t.name === '--button').uses, ['shared/aliases.css:3']);
});

test('lists only the tokens that the edited lines define, use or scope', (t) => {
  const { root, write, git } = fixture(t);
  const commit = () =>
    git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '-qam', 'next');
  const names = () =>
    collectEvidence(root, 'HEAD', ts)
      .tokens.map((token) => token.name)
      .sort();
  write('base.css', ':root {\n  --base: #0a0b0c;\n  --sibling:\n    #0d0e0f;\n}\n');
  write('alias.css', ':root {\n  --action: var(--base);\n  --other: var(--sibling);\n}\n');
  write('card.css', '.card {\n  color: var(--action);\n}\n.note { color: var(--other); }\n');
  git('add', '.');
  commit();

  // One edited value leaves the other definition in the same file out.
  write('base.css', ':root {\n  --base: blue;\n  --sibling:\n    #0d0e0f;\n}\n');
  assert.deepEqual(names(), ['--action', '--base']);

  // A value on its own line still belongs to the declaration that starts above it.
  write('base.css', ':root {\n  --base: #0a0b0c;\n  --sibling:\n    red;\n}\n');
  assert.deepEqual(names(), ['--other', '--sibling']);

  // An edited selector changes where every declaration in its block applies.
  write('base.css', '.dark {\n  --base: #0a0b0c;\n  --sibling:\n    #0d0e0f;\n}\n');
  assert.deepEqual(names(), ['--action', '--base', '--other', '--sibling']);

  // A removed definition keeps its remaining uses in the report.
  write('base.css', ':root {\n  --sibling:\n    #0d0e0f;\n}\n');
  assert.deepEqual(names(), ['--action', '--base']);

  // An edited consumer lists the token on that line only.
  write('base.css', ':root {\n  --base: #0a0b0c;\n  --sibling:\n    #0d0e0f;\n}\n');
  write(
    'card.css',
    '.card {\n  color: var(--action);\n}\n.note { color: var(--other); margin: 0; }\n',
  );
  assert.deepEqual(names(), ['--other', '--sibling']);

  // A new file has no earlier version, so all of it counts as edited.
  git('checkout', '-q', '--', 'card.css');
  write('new.css', '.a { color: var(--base); }\n.b { color: var(--sibling); }\n');
  assert.deepEqual(names(), ['--base', '--sibling']);
});

// Each case commits `before` as screen.css next to a token file, writes `after` and reads the
// tokens the helper reports for that edit.
function screenEdit(t, before, after) {
  const { root, write, git } = fixture(t);
  write('ink.css', ':root { --ink: navy; --paper: white; }\n');
  write('screen.css', before);
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '-qm', 'screen');
  if (after === null) rmSync(path.join(root, 'screen.css'));
  else write('screen.css', after);
  return collectEvidence(root, 'HEAD', ts).tokens;
}
const ink = (line) => [{ name: '--ink', definitions: ['ink.css:1'], uses: ['screen.css:' + line] }];

test('keeps a token whose selector lost one line', (t) => {
  assert.deepEqual(
    screenEdit(t, '.a,\n.b {\n color: var(--ink);\n}\n', '.b {\n color: var(--ink);\n}\n'),
    ink(2),
  );
});

test('keeps a token whose media condition was removed', (t) => {
  assert.deepEqual(
    screenEdit(
      t,
      '@media (min-width: 800px) {\n.b {\n color: var(--ink);\n}\n}\n',
      '.b {\n color: var(--ink);\n}\n',
    ),
    ink(2),
  );
});

test('keeps a token under a removed outer condition of nested media rules', (t) => {
  assert.deepEqual(
    screenEdit(
      t,
      '@media print {\n@media (min-width: 800px) {\n.b {\n color: var(--ink);\n}\n}\n}\n',
      '@media (min-width: 800px) {\n.b {\n color: var(--ink);\n}\n}\n',
    ),
    ink(3),
  );
});

test('leaves a token out when another declaration line is removed', (t) => {
  assert.deepEqual(
    screenEdit(
      t,
      '.b {\n color: var(--ink);\n margin: 0;\n}\n.c {\n padding: 0;\n}\n',
      '.b {\n color: var(--ink);\n}\n.c {\n}\n',
    ),
    [],
  );
});

test('keeps a token that an edit replaced with a literal value', (t) => {
  assert.deepEqual(
    screenEdit(
      t,
      '.b {\n color: var(--ink);\n}\n.c {\n color: var(--ink);\n}\n',
      '.b {\n color: #000;\n}\n.c {\n color: var(--ink);\n}\n',
    ),
    ink(5),
  );
});

test('keeps a token when the middle line of its value is removed', (t) => {
  assert.deepEqual(
    screenEdit(
      t,
      '.b {\n background:\n  linear-gradient(red, blue),\n  var(--ink);\n margin: 0;\n}\n',
      '.b {\n background:\n  var(--ink);\n margin: 0;\n}\n',
    ),
    ink(3),
  );
});

test('reports each token on a line that holds several declarations', (t) => {
  assert.deepEqual(
    screenEdit(
      t,
      '.b { color: var(--ink); background: var(--paper); margin: 0; }\n.c {\n color: var(--ink);\n}\n',
      '.b { color: var(--ink); background: var(--paper); margin: 1px; }\n.c {\n color: var(--ink);\n}\n',
    ).map((token) => [token.name, token.uses]),
    [
      ['--ink', ['screen.css:1', 'screen.css:3']],
      ['--paper', ['screen.css:1']],
    ],
  );
});

test('keeps only the theme block whose selector changed', (t) => {
  assert.deepEqual(
    screenEdit(
      t,
      '.light {\n color: var(--ink);\n}\n.dark {\n background: var(--paper);\n}\n',
      '.light {\n color: var(--ink);\n}\n.night {\n background: var(--paper);\n}\n',
    ),
    [{ name: '--paper', definitions: ['ink.css:1'], uses: ['screen.css:5'] }],
  );
});

test('keeps every token in a stylesheet whose layer order statement changed', (t) => {
  const layers =
    '@layer reset {\n.b {\n color: black;\n}\n}\n@layer theme {\n.b {\n color: var(--ink);\n}\n}\n';
  assert.deepEqual(
    screenEdit(t, '@layer reset, theme;\n' + layers, '@layer theme, reset;\n' + layers),
    ink(9),
  );
});

test('keeps every token in a stylesheet that lost or gained an at-rule statement', (t) => {
  const rule = '.b {\n color: var(--ink);\n}\n';
  assert.deepEqual(screenEdit(t, "@import './reset.css';\n" + rule, rule), ink(2));
  assert.deepEqual(screenEdit(t, rule, '/* order */ @layer theme, reset;\n' + rule), ink(3));
});

test('leaves a token out when a rule without tokens is added after it', (t) => {
  const rule = '.b {\n color: var(--ink);\n}\n';
  assert.deepEqual(screenEdit(t, rule, rule + '.c {\n margin: 0;\n}\n'), []);
  // An at-rule statement inside a block, such as a utility mixin, stays a local edit.
  assert.deepEqual(
    screenEdit(t, rule + '.c {\n @apply box;\n}\n', rule + '.c {\n @apply card;\n}\n'),
    [],
  );
});

test('keeps a token when a rule with the same selector and property is added or removed', (t) => {
  const rule = '.b {\n color: var(--ink);\n}\n';
  const literal = '.b {\n color: red;\n}\n';
  assert.deepEqual(screenEdit(t, rule, rule + literal), ink(2));
  assert.deepEqual(screenEdit(t, literal + rule, rule), ink(2));
  assert.deepEqual(
    screenEdit(t, rule, rule + '@media print {\n.a,\n.b {\n COLOR: red\n}\n}\n'),
    ink(2),
  );
});

test('keeps a token when another stylesheet overrides its declaration', (t) => {
  const { root, write, git } = fixture(t);
  write('ink.css', ':root { --ink: navy; --paper: white; }\n');
  write('screen.css', '.b {\n color: var(--ink);\n background: var(--paper);\n}\n');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '-qm', 'screen');
  write('override.css', '.b { color: red; }\n');
  assert.deepEqual(collectEvidence(root, 'HEAD', ts).tokens, [
    { name: '--ink', definitions: ['ink.css:1'], uses: ['screen.css:2'] },
  ]);
});

test('leaves a token out when an added rule shares only its selector or only its property', (t) => {
  const rule = '.b {\n color: var(--ink);\n}\n';
  assert.deepEqual(screenEdit(t, rule, rule + '.b {\n margin: 0;\n}\n'), []);
  assert.deepEqual(screenEdit(t, rule, rule + '.c {\n color: red;\n}\n'), []);
});

test('finds token uses in unchanged Sass and Less files', (t) => {
  const { root, write, git } = fixture(t);
  write('ink.css', ':root {\n  --ink: navy;\n  --paper: white;\n}\n');
  write(
    'card.scss',
    '// color: var(--ghost);\n.card {\n  background: url(http://example.com/a.png);\n  &:hover {\n    color: var(--ink);\n  }\n}\n',
  );
  write('note.less', '.note {\n  .inner { color: var(--ink); }\n  // border: var(--ghost);\n}\n');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '-qm', 'styles');
  write('ink.css', ':root {\n  --ink: black;\n  --paper: white;\n}\n');
  const evidence = collectEvidence(root, 'HEAD', ts);
  assert.deepEqual(evidence.tokens, [
    { name: '--ink', definitions: ['ink.css:2'], uses: ['card.scss:5', 'note.less:2'] },
  ]);
  assert.deepEqual(evidence.unverified, []);
});

test('reads edited lines in Sass files', (t) => {
  const { root, write, git } = fixture(t);
  write('ink.css', ':root { --ink: navy; --paper: white; }\n');
  write(
    'card.scss',
    '.card {\n  color: var(--ink);\n  .body {\n    background: var(--paper);\n  }\n}\n',
  );
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '-qm', 'styles');
  write(
    'card.scss',
    '.card {\n  color: var(--ink);\n  .body {\n    background: var(--paper);\n    margin: 0;\n  }\n}\n',
  );
  assert.deepEqual(collectEvidence(root, 'HEAD', ts).tokens, []);
  write(
    'card.scss',
    '.card {\n  color: var(--ink);\n  .main {\n    background: var(--paper);\n  }\n}\n',
  );
  assert.deepEqual(
    collectEvidence(root, 'HEAD', ts).tokens.map((token) => token.name),
    ['--paper'],
  );
});

test('reads edited lines for a path with a space and non-ASCII letters', (t) => {
  const { root, write, git } = fixture(t);
  write('ink.css', ':root { --ink: navy; --paper: white; }\n');
  write('화면 a.css', '.b {\n color: var(--ink);\n}\n.c {\n color: var(--paper);\n}\n');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '-qm', 'screen');
  write('화면 a.css', '.b {\n color: var(--ink);\n}\n.c {\n background: var(--paper);\n}\n');
  assert.deepEqual(collectEvidence(root, 'HEAD', ts).tokens, [
    { name: '--paper', definitions: ['ink.css:1'], uses: ['화면 a.css:5'] },
  ]);
});

test('keeps the definitions of tokens that a deleted stylesheet used', (t) => {
  assert.deepEqual(screenEdit(t, '.b {\n color: var(--ink);\n}\n', null), [
    { name: '--ink', definitions: ['ink.css:1'], uses: [] },
  ]);
});

test('matches static JSX expressions and leaves dynamic IDs unverified', (t) => {
  const { root, write } = fixture(t);
  write(
    'Panel.tsx',
    [
      "import { Button as Save } from '@/ui';",
      '<Save id={(`save`)} />;',
      '<Save id={"cancel" as const} />;',
      '<Save id={("apply")} />;',
      '<Save id={`item-${id}`} />;',
      '<Save id={dynamic as "other"} />;',
      '<Save id={("confirm" satisfies string)!} />;',
      '<Save id={dynamic satisfies string} />;',
    ].join('\n'),
  );
  const rules = ['save', 'cancel', 'apply', 'item-1', 'other', 'confirm'].map((id) => ({ id }));
  const { elements } = collectEvidence(root, 'HEAD', ts, rules);
  assert.deepEqual(
    elements.map((el) => [el.id, el.source, el.imported, el.at]),
    [
      ['save', '@/ui', 'Button', 'Panel.tsx:2'],
      ['cancel', '@/ui', 'Button', 'Panel.tsx:3'],
      ['apply', '@/ui', 'Button', 'Panel.tsx:4'],
      ['confirm', '@/ui', 'Button', 'Panel.tsx:7'],
    ],
  );
});

test('tracks top-level const aliases without treating mutable or shadowed names as imports', (t) => {
  const { root, write } = fixture(t);
  write(
    'Panel.tsx',
    [
      "import {Button as Save} from './ui';",
      'const Confirm = Save, Action = Confirm;',
      'let Mutable = Save; const button = Save;',
      'const Wrapped = () => <Save/>;',
      'function Local(Action){return <Action/>}',
      "const screen = <><Action id='save'/><Mutable/><Wrapped/><button/></>;",
    ].join('\n'),
  );
  const result = collectEvidence(root, 'HEAD', ts, [{ id: 'save' }]);
  assert.ok(!result.components.some((c) => c.name === 'button'));
  assert.equal(result.elements[0].imported, 'Button');
  assert.equal(result.elements[0].source, './ui');
  assert.deepEqual(result.components.find((c) => c.name === 'Action')?.uses, ['Panel.tsx:6']);
  assert.equal(result.unverified.length, 3);
});

test('tracks namespace exports through const aliases and rejects nested properties', (t) => {
  const { root, write } = fixture(t);
  write(
    'Actions.tsx',
    [
      "import * as UI from './ui';",
      'const Kit=UI, Save=Kit.Button, Confirm=Save;',
      'const Icon=Save.Icon, Nested=UI.Button.Icon, Dynamic=UI[key];',
      "const actions=<><Confirm id='save'/><Icon/><Nested/><Dynamic/></>;",
    ].join('\n'),
  );
  const result = collectEvidence(root, 'HEAD', ts, [{ id: 'save' }]);
  assert.deepEqual(result.components, [
    {
      name: 'Confirm',
      imported: 'Button',
      source: './ui',
      at: 'Actions.tsx:1',
      uses: ['Actions.tsx:4'],
    },
  ]);
  assert.equal(result.elements[0].imported, 'Button');
  assert.equal(result.unverified.length, 3);
});

test('traces unchanged consumers when a definition is renamed or its file disappears', (t) => {
  const { root, git, write } = fixture(t);
  write('old theme.css', ':root { --brand: #123456; /* --ignored: red; */ }');
  write(
    'shared/button.css',
    ':root { --button:var(--brand); --unrelated:var(--ignored) }\nbutton { color:var(--button) }',
  );
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '-qm', 'tokens');
  const verify = () => {
    const { tokens } = collectEvidence(root, 'HEAD', ts);
    assert.deepEqual(
      tokens.find((t) => t.name === '--brand'),
      { name: '--brand', definitions: [], uses: ['shared/button.css:1'] },
    );
    assert.deepEqual(tokens.find((t) => t.name === '--button').uses, ['shared/button.css:2']);
    assert.ok(!tokens.some((t) => t.name === '--unrelated'));
  };
  write('old theme.css', ':root { --new-brand:blue }');
  verify();
  git('rm', '-f', 'old theme.css');
  verify();
});

test('traces named re-exports without changing the public import used for policy checks', (t) => {
  const { root, git, write } = fixture(t);
  write(
    'shared/index.ts',
    "export type {Action} from './types';\nexport { Button as Action } from './controls';",
  );
  write('shared/controls.ts', "export { default as Button } from './Button';");
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '-qm', 'barrels');
  write('Panel.tsx', "import {Action} from './shared';const view=<Action id='save'/>;");
  const evidence = collectEvidence(root, 'HEAD', ts);
  assert.deepEqual(evidence.components[0].reexports, [
    { at: 'shared/index.ts:2', source: './controls', imported: 'Button' },
    { at: 'shared/controls.ts:1', source: './Button', imported: 'default' },
  ]);
  const policy = collectEvidence(root, 'HEAD', ts, [{ id: 'save' }]);
  assert.equal(policy.elements[0].source, './shared');
  assert.equal(policy.elements[0].imported, 'Action');
  write('shared/controls.ts', "export { Action as Button } from './index';");
  assert.match(collectEvidence(root, 'HEAD', ts).unverified.join(' '), /cycle/);
  write('shared/controls.ts', "export * from './Button';");
  assert.deepEqual(collectEvidence(root, 'HEAD', ts).components[0].reexports[1], {
    at: 'shared/controls.ts:1',
    source: './Button',
    imported: 'Button',
  });
});

test('follows export star statements to the one module that provides the name', async (t) => {
  const { root, git, write } = fixture(t);
  mkdirSync(path.join(root, 'kit'));
  write(
    'kit/index.ts',
    "export * from './forms';\nexport * from './layout';\nexport * from './index';",
  );
  write('kit/forms.ts', "export * from './Button';\nexport { Field } from './Field';");
  write(
    'kit/layout.ts',
    'export const Stack = () => null;\nconst Hidden = 1;\nexport { Hidden as Grid };',
  );
  write('kit/Button.tsx', 'export function Button() { return null; }\nexport class Toggle {}');
  write('kit/Field.tsx', 'export const Field = () => null;');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '-qm', 'kit');
  write(
    'Page.tsx',
    "import { Button, Field, Grid, Missing } from './kit';\nconst view = <><Button /><Field /><Grid /><Missing /></>;",
  );
  const trace = (parser) =>
    collectEvidence(root, 'HEAD', parser).components.map((item) => [item.name, item.reexports]);
  const expected = [
    [
      'Button',
      [
        { at: 'kit/index.ts:1', source: './forms', imported: 'Button' },
        { at: 'kit/forms.ts:1', source: './Button', imported: 'Button' },
      ],
    ],
    [
      'Field',
      [
        { at: 'kit/index.ts:1', source: './forms', imported: 'Field' },
        { at: 'kit/forms.ts:2', source: './Field', imported: 'Field' },
      ],
    ],
    ['Grid', [{ at: 'kit/index.ts:2', source: './layout', imported: 'Grid' }]],
    ['Missing', undefined],
  ];
  assert.deepEqual(trace(ts), expected);
  const native = await loadParser(createRequire(import.meta.url), root, 'typescript-7');
  t.after(() => native.close());
  assert.deepEqual(trace(native), expected);

  // Two star exports that both provide the name leave the choice to the reviewer.
  write('kit/layout.ts', 'export const Stack = () => null;\nexport const Button = 1;');
  const evidence = collectEvidence(root, 'HEAD', ts);
  assert.equal(evidence.components[0].reexports, undefined);
  assert.match(
    evidence.unverified.join('\n'),
    /kit\/index\.ts Button has 2 export star candidates/,
  );
});

test('traces re-exports written with emitted JavaScript names and directory specifiers', (t) => {
  const { root, git, write } = fixture(t);
  mkdirSync(path.join(root, 'shared/nested'));
  write('shared/index.ts', "export { Button as Primary } from './Button.js';");
  write('shared.ts', "export { Other as Primary } from './other';");
  write('kit.ts', "export { Primary as Action } from './shared/index.js';");
  write('slash.ts', "export { Primary as Action } from './shared/';");
  write('shared/local.ts', "export { Primary as Action } from '.';");
  write('shared/nested/kit.ts', "export { Primary as Action } from '..';");
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.com', 'commit', '-qm', 'barrels');
  const panel = (source) =>
    `import {Action as Go} from '${source}';\nfunction Label(){const Go='label';return <b>{Go}</b>}\nconst view=<Go/>;`;
  write('Panel.tsx', panel('./kit.js'));
  write('Slash.tsx', panel('./slash'));
  write('shared/Local.tsx', panel('./local'));
  write('shared/nested/Deep.tsx', panel('./kit'));
  const barrel = { at: 'shared/index.ts:1', source: './Button.js', imported: 'Button' };
  const trace = () =>
    Object.fromEntries(collectEvidence(root, 'HEAD', ts).components.map((c) => [c.at, c]));
  const traced = trace();
  assert.deepEqual(traced['Panel.tsx:1'], {
    name: 'Go',
    imported: 'Action',
    source: './kit.js',
    at: 'Panel.tsx:1',
    uses: ['Panel.tsx:3'],
    reexports: [{ at: 'kit.ts:1', source: './shared/index.js', imported: 'Primary' }, barrel],
  });
  assert.deepEqual(traced['Slash.tsx:1'].reexports, [
    { at: 'slash.ts:1', source: './shared/', imported: 'Primary' },
    barrel,
  ]);
  assert.deepEqual(traced['shared/Local.tsx:1'].reexports, [
    { at: 'shared/local.ts:1', source: '.', imported: 'Primary' },
    barrel,
  ]);
  assert.deepEqual(traced['shared/nested/Deep.tsx:1'].reexports, [
    { at: 'shared/nested/kit.ts:1', source: '..', imported: 'Primary' },
    barrel,
  ]);
  write('kit.js', "export { Other as Action } from './other.js';");
  assert.equal(trace()['Panel.tsx:1'].reexports, undefined);
});

test('reports JS and TS files as unverified when the installed TypeScript has no compiler API', (t) => {
  const { root, write } = fixture(t);
  write('Page.tsx', "import { Button } from './shared/Button';\nexport const view = <Button />;");
  write('page.css', '.page { color: var(--accent); }');
  // TypeScript 7 exports only its version from the package entry point.
  const result = collectEvidence(root, 'HEAD', { version: '7.1.2', versionMajorMinor: '7.1' });
  assert.deepEqual(result.components, []);
  assert.deepEqual(result.unverified, ['Page.tsx needs the compiler API of TypeScript 5, 6 or 7']);
  assert.deepEqual(result.tokens[0].uses, ['page.css:1']);
  mkdirSync(path.join(root, 'node_modules/typescript'), { recursive: true });
  write('node_modules/typescript/package.json', '{"version":"7.1.2","main":"index.js"}');
  write('node_modules/typescript/index.js', "exports.version = '7.1.2';");
  write('.gitignore', 'node_modules');
  const output = execFileSync(process.execPath, [path.resolve('scripts/design-evidence.mjs')], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.deepEqual(JSON.parse(output).unverified, [
    'Page.tsx needs the compiler API of TypeScript 5, 6 or 7',
  ]);
});

test('reads JSX through the TypeScript 7 native API with the same result as TypeScript 5', async (t) => {
  const { root, write } = fixture(t);
  mkdirSync(path.join(root, 'ui'));
  write(
    'ui/index.ts',
    "// 재내보내기\nexport { Button as Action, type Props } from './Button.js';",
  );
  write('ui/Button.tsx', 'export function Button(){return null}');
  write(
    'Page.tsx',
    [
      '// 한글 주석',
      "import Def, { Action, type Props } from './ui';",
      "import * as Kit from './shared/Button';",
      'const Confirm = Action, Member = Kit.Button;',
      'let Mutable = Action;',
      'function Shadow({ Action }) { return <Action id="save" />; }',
      'const view = <><Action id={("save" as string)!} /><Confirm /><Member /><Kit.Button id="save" />',
      '<Kit.Button.Icon /><Mutable /><Def {...props} id="save" /><button id={`native`} /><Missing /></>;',
      "import('./lazy');",
    ].join('\n'),
  );
  write('legacy.jsx', "import { Button } from './shared/Button';\nexport const a = <Button />;");
  const native = await loadParser(createRequire(import.meta.url), root, 'typescript-7');
  t.after(() => native.close());
  assert.equal(native.createProgram, undefined);
  const plain = collectEvidence(root, 'HEAD', native);
  assert.deepEqual(plain, collectEvidence(root, 'HEAD', ts));
  assert.deepEqual(
    plain.components.map((item) => [item.name, item.imported, item.uses.length]),
    [
      ['Action', 'Action', 1],
      ['Confirm', 'Action', 1],
      ['Member', 'Button', 1],
      ['Kit.Button', '*', 1],
      ['Kit.Button.Icon', '*', 1],
      ['Def', 'default', 1],
      ['Button', 'Button', 1],
    ],
  );
  assert.deepEqual(plain.components[0].reexports, [
    { at: 'ui/index.ts:2', source: './Button.js', imported: 'Button' },
  ]);
  assert.deepEqual(plain.unverified, [
    'Page.tsx:6 Action has no direct static import',
    'Page.tsx:8 Mutable has no direct static import',
    'Page.tsx:8 Missing has no direct static import',
    'Page.tsx:9 dynamic import',
  ]);
  const rules = ['save', 'native'].map((id) => ({ id }));
  const linked = collectEvidence(root, 'HEAD', native, rules);
  assert.deepEqual(linked, collectEvidence(root, 'HEAD', ts, rules));
  assert.deepEqual(
    linked.elements.map((item) => [item.id, item.kind, item.imported, item.at]),
    [
      ['save', undefined, undefined, 'Page.tsx:6'],
      ['save', 'import', 'Action', 'Page.tsx:7'],
      ['save', 'import', 'Button', 'Page.tsx:7'],
      ['save', 'import', 'default', 'Page.tsx:8'],
      ['native', 'native', undefined, 'Page.tsx:8'],
    ],
  );
});

test('prints component evidence in a project that installs TypeScript 7', (t) => {
  const { root, write } = fixture(t);
  write('Page.tsx', "import { Button } from './shared/Button';\nexport const view = <Button />;");
  mkdirSync(path.join(root, 'node_modules'));
  symlinkSync(
    realpathSync('node_modules/typescript-7'),
    path.join(root, 'node_modules/typescript'),
    'junction',
  );
  write('.gitignore', 'node_modules');
  const output = execFileSync(process.execPath, [path.resolve('scripts/design-evidence.mjs')], {
    cwd: root,
    encoding: 'utf8',
    timeout: 20000,
  });
  const { components, unverified } = JSON.parse(output);
  assert.deepEqual(components[0].uses, ['Page.tsx:2']);
  assert.deepEqual(unverified, []);
});

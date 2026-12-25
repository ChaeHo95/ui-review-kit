import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const read = (file) => readFileSync(file, 'utf8');
const { version } = JSON.parse(read('packages/cli/package.json'));
const files = [
  'README.md',
  'SKILL.md',
  '.github/SECURITY.md',
  ...readdirSync('docs')
    .filter((name) => name.endsWith('.md'))
    .map((name) => 'docs/' + name),
];
const project = 'https://github.com/chaeho95/ui-review-kit';

// The list of the guides is the only place that names their order and category.
const guides = read('docs/README.md')
  .split(/^## /m)
  .slice(1)
  .flatMap((part) =>
    Array.from(part.matchAll(/^\| \[([^\]]+)\]\(([a-z-]+\.md)\) +\|/gm), ([, title, name]) => ({
      title,
      name,
      category: part.split('\n')[0],
    })),
  );

/** The anchors that GitHub makes from the headings, and the ones that a page sets itself. */
function anchorsOf(file) {
  const text = read(file).replace(/^```[\s\S]*?^```/gm, '');
  return [
    ...Array.from(text.matchAll(/^#+ (.+)$/gm), ([, heading]) =>
      heading
        .toLowerCase()
        .replace(/[^\p{L}\p{N}_ -]/gu, '')
        .replaceAll(' ', '-'),
    ),
    ...Array.from(text.matchAll(/<a id="([^"]+)"><\/a>/g), ([, id]) => id),
  ];
}

for (const file of files) {
  const text = read(file);
  test(file + ' uses the current CLI and valid examples', () => {
    for (const [, spec] of text.matchAll(
      /(?:pnpm (?:add -D|dlx)|npm install -D|npx) (ui-review-kit[^\s`"]*)/g,
    )) {
      assert.equal(spec, 'ui-review-kit@' + version);
    }
    for (const [, lang, code] of text.matchAll(/^```(json|bash)\n([\s\S]*?)\n```$/gm)) {
      if (lang === 'bash') {
        if (process.platform !== 'win32') execFileSync('bash', ['-n'], { input: code });
      } else {
        const config = JSON.parse(code);
        if (config.mcpServers)
          assert.deepEqual(config.mcpServers['ui-review-kit'].args, [
            'dlx',
            'ui-review-kit@' + version,
            'mcp',
          ]);
      }
    }
    const body = text.replace(/^---\n[\s\S]*?\n---\n/, '');
    assert.doesNotMatch(
      body,
      /[\u202f\u00a0\u200b-\u200f\u2060\ufeff\u00ad·—‘’“”\p{Extended_Pictographic}]|^- \*\*[^\n]*:\*\*|^---$/gmu,
    );
  });

  test(file + ' links to existing local files and headings', () => {
    for (const [, url] of text.matchAll(/\]\(([^)]+)\)/g)) {
      const [link, anchor] = url.split('#');
      let target;
      if (link === project) target = 'README.md';
      else if (link.startsWith(project + '/blob/main/'))
        target = link.slice((project + '/blob/main/').length);
      else if (link.startsWith('https://')) continue;
      else target = link ? path.join(path.dirname(file), link) : file;
      assert.ok(statSync(target).isFile(), url);
      if (anchor) assert.ok(anchorsOf(target).includes(anchor), url);
    }
  });
}

test('the list of the guides names every page once', () => {
  assert.deepEqual(
    guides.map(({ name }) => name).toSorted(),
    readdirSync('docs').filter((name) => name.endsWith('.md') && name !== 'README.md'),
  );
});

for (const [index, { title, name, category }] of guides.entries()) {
  test(`docs/${name} leads to its category and to the pages next to it`, () => {
    const lines = read('docs/' + name)
      .trim()
      .split('\n');
    const link = (label, page) => (page ? [`[${label}: ${page.title}](${page.name})`] : []);
    assert.equal(lines[0], `[ui-review-kit](../README.md) / [Guides](README.md) / ${category}`);
    assert.equal(lines[2], '# ' + title);
    assert.equal(
      lines.at(-1),
      [
        ...link('Previous', guides[index - 1]),
        '[All guides](README.md)',
        ...link('Next', guides[index + 1]),
      ].join(' | '),
    );
  });
}

test('the README is a summary that links to every guide', () => {
  const readme = read('README.md');
  assert.ok(readme.split('\n').length <= 150, 'Move details to a guide');
  for (const { title, name } of guides)
    assert.ok(readme.includes(`[${title}](${project}/blob/main/docs/${name})`), name);
  assert.ok(readme.includes(`(${project}/blob/main/docs/README.md)`));
});

// npm keeps the README and the agent guide of every version, and their links open these pages.
test('links from published versions still lead to a section', () => {
  for (const link of [
    'agents.md#approval-prompts',
    'agents.md#check-a-design-policy',
    'agents.md#install-the-agent-guide',
    'agents.md#review-procedure',
    'agents.md#review-sign-in-and-role-specific-screens',
    'agents.md#share-a-read-only-report',
    'agents.md#source-evidence-helper-scope-and-boundaries',
    'auth.md#compare-roles-and-interactions',
    'checks.md#tested-edits',
    'cli.md#set-up-a-project',
    'reports.md#compare-report-history',
  ]) {
    const [name, anchor] = link.split('#');
    assert.ok(anchorsOf('docs/' + name).includes(anchor), link);
  }
});

test('the reference pages list every option, config key and error code', () => {
  const source = (file) => read('packages/cli/' + file);
  const help = source('src/index.ts').split('export function formatHelp')[1].split('\n}')[0];
  const options = new Set(help.match(/--[a-z][a-z-]+/g));
  assert.ok(options.size > 30);
  for (const option of options)
    assert.ok(read('docs/cli.md').includes('`' + option), 'cli.md does not list ' + option);
  const rows = (file) => Array.from(read(file).matchAll(/^\| `([^`]+)`/gm), ([, name]) => name);
  for (const key of Object.keys(JSON.parse(source('ui-review-kit.schema.json')).properties))
    assert.ok(rows('docs/configuration.md').includes(key), 'configuration.md does not list ' + key);
  const codes = source('src/json-output.ts').match(/type CliErrorCode =([^;]+);/)[1];
  for (const [code] of codes.matchAll(/[A-Z_]{5,}/g))
    assert.ok(rows('docs/troubleshooting.md').includes(code), 'troubleshooting.md: ' + code);
});

test('the hint of a damaged plan names the page with the plan format', () => {
  const page = read('packages/cli/src/scenario-plan.ts').match(/docs\/[a-z-]+\.md/)[0];
  assert.ok(read(page).includes('"roles": ['), page);
});

test('a security problem has a private way to the maintainer', () => {
  assert.ok(read('.github/SECURITY.md').includes(`](${project}/security/advisories/new)`));
  for (const file of ['README.md', 'docs/troubleshooting.md'])
    assert.ok(read(file).includes(`](${project}/security/policy)`), file);
});

// An agent that reads only the bundled guide must not have to guess a flag or a field name.
test('SKILL.md names the sign-in, theme and scenario inputs an agent needs', () => {
  const guide = read('SKILL.md');
  for (const term of [
    '--storage-state',
    '--header',
    '`storageState`',
    '`headers`',
    '--color-scheme dark',
    '`colorScheme',
    '"roles"',
    '"viewport"',
    '`TIMEOUT`',
    '`STEP_FAILED`',
    '`WRONG_ORIGIN`',
    'results[].exitCode',
    '"audit"',
    '`headerEnv`',
    'index.html',
    'urk doctor',
    'urk init',
  ]) {
    assert.ok(guide.includes(term), 'SKILL.md does not mention ' + term);
  }
});

test('the guides list every stdio MCP tool', () => {
  const server = read('packages/cli/src/mcp/errors.ts').match(/type McpToolName =([^;]+);/)[1];
  const names = Array.from(server.matchAll(/'(\w+)'/g), (match) => match[1]);
  assert.equal(names.length, 7);
  const checks = read('SKILL.md').split('## Choose a check')[1].split('\n## ')[0];
  const reference = read('docs/mcp.md');
  for (const name of names) {
    assert.match(checks, new RegExp(`^\\|[^|]+\\| \`${name}\` +\\|`, 'm'), name);
    assert.match(reference, new RegExp(`^\\| \`${name}\` +\\|`, 'm'), name);
  }
});

test('the guides cover the setup commands and the scenario extras', () => {
  for (const [file, terms] of [
    ['README.md', ['urk doctor', 'urk init']],
    ['docs/cli.md', ['urk doctor', 'urk init']],
    ['docs/getting-started.md', ['urk doctor', 'urk inspect', '--base-ref', 'npx urk']],
    ['docs/agents.md', ['urk doctor', 'urk init']],
    ['docs/mcp.md', ['kind: "audit"', 'urk init --mcp']],
    ['docs/scenarios.md', ['`headerEnv`', '`run_scenario`', 'index.html']],
  ])
    for (const term of terms)
      assert.ok(read(file).includes(term), `${file} does not mention ${term}`);
});

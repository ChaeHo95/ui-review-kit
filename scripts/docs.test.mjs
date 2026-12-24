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
  ...readdirSync('docs')
    .filter((name) => name.endsWith('.md'))
    .map((name) => 'docs/' + name),
];
const project = 'https://github.com/chaeho95/ui-review-kit';

for (const file of files) {
  const text = read(file);
  test(file + ' uses the current CLI and valid examples', () => {
    for (const [, spec] of text.matchAll(/pnpm (?:add -D|dlx) (ui-review-kit[^\s`"]*)/g)) {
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
      if (anchor) {
        const headings = Array.from(read(target).matchAll(/^#+ (.+)$/gm), (m) =>
          m[1].toLowerCase().replaceAll(' ', '-'),
        );
        assert.ok(headings.includes(anchor), url);
      }
    }
  });
}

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
  const reference = read('docs/agents.md');
  for (const name of names) {
    assert.match(checks, new RegExp(`^\\|[^|]+\\| \`${name}\` +\\|`, 'm'), name);
    assert.match(reference, new RegExp(`^\\| \`${name}\` +\\|`, 'm'), name);
  }
});

test('the guides cover the setup commands and the scenario extras', () => {
  for (const [file, terms] of [
    ['README.md', ['urk doctor', 'urk init']],
    ['docs/cli.md', ['urk doctor', 'urk init']],
    ['docs/agents.md', ['kind: "audit"', 'urk doctor', 'urk init']],
    ['docs/auth.md', ['`headerEnv`', '`run_scenario`', 'index.html']],
  ])
    for (const term of terms)
      assert.ok(read(file).includes(term), `${file} does not mention ${term}`);
});

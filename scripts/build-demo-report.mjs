import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const demoAppDir = path.join(repoRoot, 'examples/demo-app');
const viteBinPath = path.join(demoAppDir, 'node_modules/vite/bin/vite.js');
const cliBinPath = path.join(repoRoot, 'packages/cli/dist/index.js');
const REPORT_MARKER = 'window.__UI_REVIEW_KIT_REPORT__=';

function parseOutDir(argv) {
  if (argv.length === 0) return path.join(repoRoot, '.demo-pages');
  if (argv.length === 2 && argv[0] === '--out' && argv[1] !== '') return path.resolve(argv[1]);
  throw new Error('Usage: node scripts/build-demo-report.mjs [--out <dir>]');
}

// Prefer the ports that the documentation uses so the demo shows familiar URLs.
function getPort(preferred) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', (error) => {
      if (preferred === 0) reject(error);
      else resolve(getPort(0));
    });
    server.listen(preferred, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function startDemoServer(variant, port) {
  const logs = [];
  const child = spawn(
    process.execPath,
    [viteBinPath, '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--bypass-lock'],
    {
      cwd: demoAppDir,
      env: { ...process.env, VITE_DEMO_VARIANT: variant },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  child.stdout.on('data', (chunk) => logs.push(String(chunk)));
  child.stderr.on('data', (chunk) => logs.push(String(chunk)));
  return { child, getLogs: () => logs.join('') };
}

async function waitForServer(url, getLogs) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // Server not ready yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${url}\n${getLogs()}`);
}

function stop({ child }) {
  if (child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', resolve);
    child.kill('SIGTERM');
  });
}

export function readEmbeddedReport(html) {
  const start = html.indexOf(REPORT_MARKER);
  assert.notEqual(start, -1, 'The page does not embed report data.');
  const end = html.indexOf(';</script>', start);
  assert.notEqual(end, -1, 'The embedded report data is not terminated.');
  return JSON.parse(html.slice(start + REPORT_MARKER.length, end));
}

export function checkDemoPage(html, privatePaths) {
  assert.match(html, /^<!doctype html>/i, 'The page must start with an HTML doctype.');
  assert.ok(html.includes('<div id="root"></div>'), 'The page must contain the viewer mount.');
  assert.match(html.trimEnd(), /<\/html>$/i, 'The page must end with a closing html tag.');

  const report = readEmbeddedReport(html);
  // Screenshot data is Base64 and can spell any short string by chance, so leave it out.
  const text = html
    .replaceAll(/data:image\/png;base64,[A-Za-z0-9+/=]+/g, '')
    .replaceAll('\\\\', '\\');
  for (const fragment of ['/Users/', '/home/', 'C:\\Users\\', ...privatePaths]) {
    assert.ok(!text.includes(fragment), `The page exposes a local path fragment: ${fragment}`);
  }

  const results = report.results;
  assert.equal(report.summary.status, 'fail');
  assert.equal(results.length, 4);
  for (const viewport of ['desktop', 'mobile']) {
    assert.ok(
      results.some((result) => result.viewport === viewport && result.screenshots.changed),
      `Expected a visual change on ${viewport}.`,
    );
  }
  assert.ok(
    results.some((result) =>
      result.newLayoutIssues.some((issue) => issue.type === 'horizontal-overflow'),
    ),
    'Expected a horizontal overflow finding.',
  );
  assert.ok(
    results.some((result) => result.newLayoutIssues.some((issue) => issue.type === 'broken-image')),
    'Expected a broken image finding.',
  );
  assert.ok(
    results.some((result) => result.newConsoleIssues.length > 0),
    'Expected a new console issue.',
  );
  assert.ok(
    results.some((result) => result.networkDiff.statusChanged.length > 0),
    'Expected a changed response status.',
  );
  return report;
}

async function main() {
  const outDir = parseOutDir(process.argv.slice(2));
  assert.ok(existsSync(cliBinPath), `Built CLI not found at ${cliBinPath}. Run "pnpm run build".`);
  assert.ok(existsSync(viteBinPath), `Vite binary not found at ${viteBinPath}.`);

  const basePort = await getPort(4173);
  const headPort = await getPort(4174);
  const baseUrl = `http://127.0.0.1:${basePort}`;
  const headUrl = `http://127.0.0.1:${headPort}`;
  const tempDir = mkdtempSync(path.join(tmpdir(), 'ui-review-kit-demo-'));
  const servers = [startDemoServer('base', basePort), startDemoServer('head', headPort)];

  try {
    await Promise.all([
      waitForServer(`${baseUrl}/`, servers[0].getLogs),
      waitForServer(`${headUrl}/`, servers[1].getLogs),
    ]);

    const run = spawnSync(
      process.execPath,
      [
        cliBinPath,
        '--base',
        baseUrl,
        '--head',
        headUrl,
        '--routes',
        '/,/pricing',
        '--out',
        tempDir,
        '--no-open',
      ],
      { cwd: tempDir, encoding: 'utf8' },
    );
    // The head variant carries intended regressions, so the comparison must fail its policy.
    assert.equal(run.status, 1, `Expected exit code 1.\n${run.stdout}\n${run.stderr}`);

    const html = readFileSync(path.join(tempDir, 'report.html'), 'utf8');
    checkDemoPage(html, [repoRoot, homedir(), tempDir]);

    mkdirSync(outDir, { recursive: true });
    writeFileSync(path.join(outDir, 'index.html'), html);
    writeFileSync(path.join(outDir, '.nojekyll'), '');

    const bytes = Buffer.byteLength(html);
    console.log(
      `Wrote ${path.join(outDir, 'index.html')} (${bytes} bytes, ${(bytes / 1024).toFixed(1)} KiB)`,
    );
  } finally {
    await Promise.all(servers.map(stop));
    rmSync(tempDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}

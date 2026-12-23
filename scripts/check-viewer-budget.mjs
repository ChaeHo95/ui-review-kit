import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

// 300 KiB for the offline viewer template, before any report data is embedded.
export const VIEWER_BUDGET_BYTES = 307200;
// Present only in the development sample report, which a production build must leave out.
const SAMPLE_MARKER = 'data:image/svg+xml;utf8,';

export function parseLimit(value) {
  if (value === undefined || value === '') return VIEWER_BUDGET_BYTES;
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit <= 0) {
    throw new Error(`The viewer budget must be a positive integer of bytes, got "${value}".`);
  }
  return limit;
}

export function checkViewerBudget(html, limit = VIEWER_BUDGET_BYTES) {
  const bytes = Buffer.byteLength(html);
  const size = `${bytes} bytes (${(bytes / 1024).toFixed(1)} KiB)`;
  if (html.includes(SAMPLE_MARKER)) {
    return {
      ok: false,
      bytes,
      message: `The viewer bundle contains the development sample report.`,
    };
  }
  if (bytes > limit) {
    return {
      ok: false,
      bytes,
      message: `The viewer bundle is ${size}, ${bytes - limit} bytes over the limit of ${limit} bytes.`,
    };
  }
  return {
    ok: true,
    bytes,
    message: `The viewer bundle is ${size}, ${limit - bytes} bytes under the limit of ${limit} bytes.`,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const file = path.join(repoRoot, 'packages/viewer/dist/index.html');
  let html;
  try {
    html = readFileSync(file, 'utf8');
  } catch {
    console.error(`Built viewer not found at ${file}. Run "pnpm run build".`);
    process.exit(1);
  }
  let result;
  try {
    // An argument or VIEWER_BUDGET_BYTES replaces the limit, for example to test a failure.
    result = checkViewerBudget(
      html,
      parseLimit(process.argv[2] ?? process.env.VIEWER_BUDGET_BYTES),
    );
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  const report = `${result.message} Gzip: ${gzipSync(html, { level: 9 }).length} bytes.`;
  if (result.ok) console.log(report);
  else console.error(report);
  process.exit(result.ok ? 0 : 1);
}

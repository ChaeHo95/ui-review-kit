import { mkdirSync, mkdtempSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { openReportInBrowser } from './open-report.js';

const dirs: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** Creates a file that leaves a mark next to itself when the system opens it. */
function writeReport(folder: string): string {
  if (process.platform === 'win32') {
    // Windows opens a script by its file type, in the same way as an HTML file.
    const file = path.join(folder, 'report.vbs');
    writeFileSync(
      file,
      'Set files = CreateObject("Scripting.FileSystemObject")\r\n' +
        'files.CreateTextFile(files.GetParentFolderName(WScript.ScriptFullName) & "\\opened.txt").Close\r\n',
    );
    return file;
  }
  const bin = path.join(folder, 'bin');
  mkdirSync(bin);
  writeFileSync(
    path.join(bin, process.platform === 'darwin' ? 'open' : 'xdg-open'),
    '#!/bin/sh\n[ -f "$1" ] && : > "$(dirname "$1")/opened.txt"\n',
    { mode: 0o755 },
  );
  vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH ?? ''}`);
  const file = path.join(folder, 'report.html');
  writeFileSync(file, '');
  return file;
}

it.each(['plain', 'two words', 'R&D', 'a^b'])(
  'opens a report in a folder named %s',
  async (name) => {
    const root = mkdtempSync(path.join(tmpdir(), 'urk-open-'));
    dirs.push(root);
    const folder = path.join(root, name);
    mkdirSync(folder);

    openReportInBrowser(writeReport(folder));
    await vi.waitFor(() => expect(existsSync(path.join(folder, 'opened.txt'))).toBe(true), {
      timeout: 10_000,
      interval: 100,
    });
  },
);

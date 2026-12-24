import { spawn } from 'node:child_process';
import path from 'node:path';

/** Opens the report with the default browser. A failure to do so never fails the run. */
export function openReportInBrowser(reportHtmlPath: string): void {
  const file = path.resolve(reportHtmlPath);
  // cmd reads `&` and `^` in a path as operators unless the path is quoted. Node.js only quotes
  // an argument with a space, so the quotes are part of the arguments here.
  const [command, args] =
    process.platform === 'win32'
      ? (['cmd', ['/c', 'start', '""', `"${file}"`]] as const)
      : ([process.platform === 'darwin' ? 'open' : 'xdg-open', [file]] as const);

  try {
    const child = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
      windowsVerbatimArguments: true,
    });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    // The report is saved, and its path is in the output.
  }
}

// Preload for the CLI in a test. It stops the moves of some files, as a program does on Windows
// while it holds them open. STOP_MOVES is a pattern for the path of the file that should move.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const pattern = new RegExp(process.env.STOP_MOVES);
const move = fs.renameSync;
fs.renameSync = (from, to) => {
  if (pattern.test(from)) throw new Error(`EPERM: operation not permitted, rename '${from}'`);
  move(from, to);
};
syncBuiltinESMExports();

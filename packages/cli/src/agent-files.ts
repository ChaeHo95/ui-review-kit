import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Folder of the agent guide in a project. */
export const SKILL_DIR = '.agents/skills/ui-review-kit';
export const SKILL_FILES = ['SKILL.md', 'scripts/design-evidence.mjs'] as const;

/** Folder of the guide inside this package. The build copies it next to the entry file. */
export function packagedSkillDir(custom?: string): string {
  const dir =
    custom ?? path.join(path.dirname(fileURLToPath(import.meta.url)), 'skills', 'ui-review-kit');
  if (!SKILL_FILES.every((file) => existsSync(path.join(dir, file))))
    throw new Error('The agent guide is missing from this package. Reinstall ui-review-kit.');
  return dir;
}

/** Reads the version that a guide names in its text. */
export function guideVersion(guide: string): string | undefined {
  return /This guide matches version (\d+\.\d+\.\d+)\./.exec(guide)?.[1];
}

/** Parses a file that a person edits. Some editors put a byte order mark at its start. */
export function parseJsonFile(text: string): unknown {
  return JSON.parse(text.replace(/^\uFEFF/, ''));
}

/** Says where a JSON text breaks. The parser message can quote the text, so it is not used. */
export function jsonErrorPosition(error: unknown): string {
  const match = /\(line (\d+) column (\d+)\)$/.exec(error instanceof Error ? error.message : '');
  return match ? ` at line ${match[1]}, column ${match[2]}` : '';
}

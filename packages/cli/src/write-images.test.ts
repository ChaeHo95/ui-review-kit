import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { InspectReport } from '@ui-review-kit/core';
import { afterEach, expect, it, vi } from 'vitest';
import { RestoreError, writeInspectImages } from './write-images.js';

const blocked = vi.hoisted(() => ({ moves: /^$/ }));
vi.mock(import('node:fs'), async (load) => {
  const fs = await load();
  const renameSync: typeof fs.renameSync = (from, to) => {
    if (blocked.moves.test(String(from))) throw new Error('EPERM');
    fs.renameSync(from, to);
  };
  return { ...fs, renameSync };
});

const out = mkdtempSync(path.join(tmpdir(), 'urk-swap-'));
afterEach(() => rmSync(out, { recursive: true, force: true }));

it('keeps the earlier files in a named folder if they cannot be put back', () => {
  const images = path.join(out, 'images');
  const save = (text: string): string[] => {
    const results = [{ route: '/', viewport: 'desktop', screenshot: Buffer.from(text) }];
    return writeInspectImages({ results } as unknown as InspectReport, out);
  };
  const [image] = save('earlier');

  // The second file of the new set cannot move, and the first set goes back.
  blocked.moves = /new-1$/;
  expect(() => save('later')).toThrow('EPERM');
  expect(readFileSync(image, 'utf8')).toBe('earlier');
  expect(readdirSync(images).sort()).toEqual(['inspect.json', path.basename(image)]);

  // A program that holds the files open stops the way back as well.
  blocked.moves = /new-1$|old-/;
  let failure: unknown;
  try {
    save('later');
  } catch (error) {
    failure = error;
  }
  const [work] = readdirSync(images).filter((name) => name.startsWith('.review-'));
  expect(failure).toBeInstanceOf(RestoreError);
  expect(String(failure)).toContain(path.join(images, work));
  const kept = path.join(images, work, 'old-0-' + path.basename(image));
  expect(readFileSync(kept, 'utf8')).toBe('earlier');
});

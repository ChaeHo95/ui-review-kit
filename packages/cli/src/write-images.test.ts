import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { InspectReport } from '@ui-review-kit/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { discard } from './busy-files.js';
import { RestoreError, swapFiles, writeInspectImages } from './write-images.js';

const blocked = vi.hoisted(() => ({ moves: /^$/, deletes: /^$/, busy: 0 }));
vi.mock(import('node:fs'), async (load) => {
  const fs = await load();
  const renameSync: typeof fs.renameSync = (from, to) => {
    if (blocked.moves.test(String(from))) throw new Error('EPERM');
    if (blocked.busy > 0) {
      blocked.busy -= 1;
      throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    }
    fs.renameSync(from, to);
  };
  const rmSync: typeof fs.rmSync = (target, options) => {
    if (blocked.deletes.test(String(target))) throw new Error('EBUSY');
    fs.rmSync(target, options);
  };
  return { ...fs, renameSync, rmSync };
});

let out: string;
beforeEach(() => {
  out = mkdtempSync(path.join(tmpdir(), 'urk-swap-'));
});
afterEach(() => {
  Object.assign(blocked, { moves: /^$/, deletes: /^$/, busy: 0 });
  vi.restoreAllMocks();
  vi.useRealTimers();
  rmSync(out, { recursive: true, force: true });
});

function save(text: string): string[] {
  const results = [{ route: '/', viewport: 'desktop', screenshot: Buffer.from(text) }];
  return writeInspectImages({ results } as unknown as InspectReport, out);
}

it('keeps the earlier files in a named folder if they cannot be put back', () => {
  const images = path.join(out, 'images');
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

it('keeps the result of a run whose working folder cannot be deleted', () => {
  blocked.deletes = /\.review-\w{6}$/;
  const [image] = save('earlier');
  expect(readFileSync(image, 'utf8')).toBe('earlier');
  blocked.moves = /new-1$/;
  expect(() => save('later')).toThrow('EPERM');
});

describe('a file that another program has open on Windows', () => {
  const useClock = () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    return vi.spyOn(Atomics, 'wait').mockImplementation((_array, _index, _value, ms) => {
      vi.advanceTimersByTime(ms ?? 0);
      return 'timed-out';
    });
  };

  it('is moved once the program closes it', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    const wait = useClock();
    const [image] = save('earlier');
    blocked.busy = 3;
    expect(save('later')).toEqual([image]);
    expect(readFileSync(image, 'utf8')).toBe('later');
    expect(wait).toHaveBeenCalledTimes(3);
    expect(readdirSync(path.dirname(image)).sort()).toEqual(['inspect.json', path.basename(image)]);
  });

  it('ends the run after two seconds, and the earlier files stay', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    const wait = useClock();
    const [image] = save('earlier');
    const started = Date.now();
    blocked.busy = Infinity;
    expect(() => save('later')).toThrow('EBUSY');
    expect(Date.now() - started).toBe(2000);
    expect(wait).toHaveBeenCalled();
    expect(readFileSync(image, 'utf8')).toBe('earlier');
  });

  it('is an error at once on other systems, where such a code means something else', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
    const wait = useClock();
    save('earlier');
    blocked.busy = 1;
    expect(() => save('later')).toThrow('EBUSY');
    expect(wait).not.toHaveBeenCalled();
  });

  it.runIf(process.platform === 'win32')('is moved and deleted with a real lock', async () => {
    // Other programs may read the file, but nobody can move or delete it until it is closed.
    // `Start-Sleep` loads a module first, and the file then stays open for a second or more.
    const hold = async (file: string) => {
      const script = `$f=[IO.File]::Open('${file}','Open','Read','Read'); [Console]::Out.WriteLine('open'); [Threading.Thread]::Sleep(400); $f.Close()`;
      const program = spawn('powershell', ['-NoProfile', '-Command', script]);
      await new Promise((resolve) => program.stdout.once('data', resolve));
    };
    const work = path.join(out, 'work');
    const temp = path.join(work, 'new-0');
    const file = path.join(out, 'report.json');
    mkdirSync(work);
    writeFileSync(file, 'earlier');
    writeFileSync(temp, 'later');
    await hold(temp);
    swapFiles(work, new Map([[file, temp]]), [file]);
    expect(readFileSync(file, 'utf8')).toBe('later');
    await hold(path.join(work, 'old-0-report.json'));
    discard(work);
    expect(existsSync(work)).toBe(false);
  });
});

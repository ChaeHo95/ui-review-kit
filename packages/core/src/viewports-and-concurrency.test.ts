import { describe, expect, it } from 'vitest';
import { mapWithConcurrency } from './concurrency.js';
import { computeInspectSummary } from './run-inspect.js';
import { parseViewportSpec } from './viewports.js';

describe('parseViewportSpec', () => {
  it('parses built-in presets and custom WxH or name:WxH specs', () => {
    expect(parseViewportSpec('desktop')).toEqual({ name: 'desktop', width: 1440, height: 900 });
    expect(parseViewportSpec('MOBILE')).toEqual({ name: 'mobile', width: 375, height: 812 });
    expect(parseViewportSpec('1280x800')).toEqual({ name: '1280x800', width: 1280, height: 800 });
    expect(parseViewportSpec('tablet:768x1024')).toEqual({
      name: 'tablet',
      width: 768,
      height: 1024,
    });
  });

  it('rejects malformed or out-of-range viewport specs', () => {
    expect(() => parseViewportSpec('tablet')).toThrow(/Invalid viewport/);
    expect(() => parseViewportSpec('0x800')).toThrow(/Invalid viewport width/);
    expect(() => parseViewportSpec('1280x0')).toThrow(/Invalid viewport height/);
    expect(() => parseViewportSpec('20000x800')).toThrow(/Invalid viewport width/);
    expect(() => parseViewportSpec('tablet:abcx800')).toThrow(/Invalid viewport/);
  });
});

describe('mapWithConcurrency', () => {
  it('limits concurrent workers and preserves deterministic input order', async () => {
    const items = [
      { id: 'first', delayMs: 40 },
      { id: 'second', delayMs: 10 },
      { id: 'third', delayMs: 30 },
      { id: 'fourth', delayMs: 5 },
      { id: 'fifth', delayMs: 15 },
    ];

    let active = 0;
    let peakActive = 0;

    const results = await mapWithConcurrency(items, 2, async (item) => {
      active += 1;
      peakActive = Math.max(peakActive, active);
      await new Promise((resolve) => setTimeout(resolve, item.delayMs));
      active -= 1;
      return item.id;
    });

    expect(peakActive).toBeLessThanOrEqual(2);
    expect(peakActive).toBe(2);
    expect(results).toEqual(['first', 'second', 'third', 'fourth', 'fifth']);
  });

  it('drains active checks and preserves the first failure without starting queued work', async () => {
    const started: number[] = [];
    const first = new Error('first check failed');
    let drained = false;
    const result = mapWithConcurrency([0, 1, 2], 2, async (item) => {
      started.push(item);
      if (item === 0) throw first;
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      drained = true;
      throw new Error('second check failed');
    });
    await expect(result).rejects.toBe(first);
    expect(drained).toBe(true);
    expect(started).toEqual([0, 1]);
  });

  it('handles empty inputs and rejects invalid concurrency values', async () => {
    expect(await mapWithConcurrency([], 2, async () => 1)).toEqual([]);
    await expect(mapWithConcurrency([1], 0, async (x) => x)).rejects.toThrow(/Invalid concurrency/);
    await expect(mapWithConcurrency([1], 1.5, async (x) => x)).rejects.toThrow(
      /Invalid concurrency/,
    );
  });
});

describe('computeInspectSummary', () => {
  it('computes pass and fail summaries from inspect check results', () => {
    const passSummary = computeInspectSummary([
      {
        route: '/',
        viewport: 'desktop',
        url: 'http://127.0.0.1:4173/',
        screenshot: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
        layoutIssues: [],
        consoleIssues: [
          { level: 'warning', source: 'console', message: 'minor warn', fingerprint: 'console:w' },
        ],
        failedRequests: [],
        status: 'pass',
      },
    ]);
    expect(passSummary).toEqual({
      totalChecks: 1,
      layoutIssues: 0,
      consoleErrors: 0,
      networkErrors: 0,
      status: 'pass',
    });

    const failSummary = computeInspectSummary([
      {
        route: '/pricing',
        viewport: 'mobile',
        url: 'http://127.0.0.1:4174/pricing',
        screenshot: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
        layoutIssues: [{ type: 'broken-image', selector: 'img.hero', detail: 'Broken image: /x' }],
        consoleIssues: [
          { level: 'error', source: 'console', message: 'boom', fingerprint: 'console:boom' },
        ],
        failedRequests: [{ method: 'GET', path: '/api/plans', status: 500 }],
        status: 'fail',
      },
    ]);
    expect(failSummary).toEqual({
      totalChecks: 1,
      layoutIssues: 1,
      consoleErrors: 1,
      networkErrors: 1,
      status: 'fail',
    });
  });
});

it('visits explicitly undefined items without skipping the rest', async () => {
  expect(await mapWithConcurrency([1, undefined, 3], 1, async (n) => n ?? 0)).toEqual([1, 0, 3]);
});

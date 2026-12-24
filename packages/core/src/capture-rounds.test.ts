import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CAPTURE_GAP_MS, captureRounds } from './capture-rounds.js';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** `loadsAt` is the time of the first capture and `movesUntil` the round of the last movement. */
type Side = { loadsAt?: number; movesUntil?: number; lastRound?: number; failsAt?: number };

async function run(...sides: Side[]) {
  const rounds = captureRounds(sides.length);
  const captures = sides.map(async ({ loadsAt = 0, movesUntil = 0, lastRound = 9, failsAt }) => {
    await wait(loadsAt);
    const times: number[] = [];
    try {
      for (let round = 0; ; round += 1) {
        if (round === failsAt) throw new Error('This side failed.');
        times.push(Date.now());
        const result = { moved: round <= movesUntil, last: round === lastRound };
        if (!(await rounds.next(round, result))) break;
      }
    } catch {
      // The other side must not wait for this one.
    } finally {
      rounds.leave();
    }
    return times;
  });
  await vi.runAllTimersAsync();
  return { chosen: rounds.chosen(), times: await Promise.all(captures) };
}

describe('captureRounds', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('takes the first round in which every side is at rest', async () => {
    expect((await run({})).chosen).toBe(1);
    expect((await run({ movesUntil: 3 })).chosen).toBe(4);
    expect((await run({}, {})).chosen).toBe(1);
    expect((await run({ movesUntil: 2 }, {})).chosen).toBe(3);
    expect((await run({}, { movesUntil: 2, loadsAt: 5000 })).chosen).toBe(3);
  });

  it('takes the first round that is the last one of a side when a page never rests', async () => {
    expect((await run({ movesUntil: 99 })).chosen).toBe(9);
    expect((await run({ movesUntil: 99 }, { movesUntil: 99, lastRound: 4 })).chosen).toBe(4);
    expect((await run({ lastRound: 2 }, { movesUntil: 99, loadsAt: 5000 })).chosen).toBe(2);
  });

  it('captures sides that are close to each other at the same moment', async () => {
    const { chosen, times } = await run({}, { loadsAt: 200, movesUntil: 1 });
    expect(chosen).toBe(2);
    expect(times).toEqual([
      [0, 200 + CAPTURE_GAP_MS, 200 + 2 * CAPTURE_GAP_MS],
      [200, 200 + CAPTURE_GAP_MS, 200 + 2 * CAPTURE_GAP_MS],
    ]);
  });

  it('shows both sides at the same time after they loaded when one of them is late', async () => {
    const { chosen, times } = await run({ movesUntil: 1 }, { loadsAt: 3000, movesUntil: 1 });
    expect(chosen).toBe(2);
    expect(times.map((side) => (side[2] ?? 0) - (side[0] ?? 0))).toEqual([
      2 * CAPTURE_GAP_MS,
      2 * CAPTURE_GAP_MS,
    ]);
  });

  it('does not hold a side when the other one has failed', async () => {
    for (const failsAt of [0, 1]) {
      const { chosen, times } = await run({ loadsAt: 1000, failsAt }, { movesUntil: 99 });
      expect(chosen).toBeUndefined();
      expect(times[1]?.length).toBeLessThan(9);
    }
  });
});

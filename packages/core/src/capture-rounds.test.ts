import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CAPTURE_GAP_MS, captureRounds } from './capture-rounds.js';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Side = {
  /** The time at which the page is there. */
  loadsAt?: number;
  /** The time from then on at which the page changes. */
  changesAt?: number[];
  /** Captures that take longer than the others, by their number. */
  stalls?: Record<number, number>;
  /** The page looks different in every capture. */
  neverRests?: boolean;
  /** The number of a capture that fails, and of one that ends this side with an error. */
  failsAt?: number;
  throwsAt?: number;
};

/** Each capture shows the page at its end, like one that had to wait for the computer. */
async function run(...sides: [Side] | [Side, Side]) {
  const { base, head } = captureRounds(sides.length);
  const rounds = sides.length === 1 ? [base] : [base, head];
  const captures = sides.map(async (side, index) => {
    const own = rounds[index];
    if (!own) throw new Error('This side is missing.');
    await wait(side.loadsAt ?? 0);
    const loadedAt = Date.now();
    const taken: { start: number; look: number }[] = [];
    const lookAt = (time: number) =>
      side.neverRests ? time : (side.changesAt ?? []).filter((change) => change <= time).length;
    try {
      for (let number = 0; ; number += 1) {
        if (number === side.throwsAt) throw new Error('This side failed.');
        const start = Date.now() - loadedAt;
        await wait(10 + (side.stalls?.[number] ?? 0));
        const end = Date.now() - loadedAt;
        const look = lookAt(end);
        const moved = look !== taken.at(-1)?.look;
        taken.push({ start, look });
        if (!(await own.next({ start, end, moved, failed: number === side.failsAt }))) break;
      }
    } catch {
      // The other side must not wait for this one.
    } finally {
      own.leave();
    }
    return taken;
  });
  await vi.runAllTimersAsync();
  const taken = await Promise.all(captures);
  const chosen = rounds.map((side) => side.chosen());
  const compared = taken.map((side, index) => side[chosen[index] ?? -1]);
  return {
    chosen,
    looks: compared.map((capture) => capture?.look),
    apart: Math.abs((compared[0]?.start ?? 0) - (compared.at(-1)?.start ?? 0)),
    starts: taken.map((side) => side.map(({ start }) => start)),
  };
}

/** It comes to rest after the first change and has another one later. */
const page = { changesAt: [100, 3500] };

describe('captureRounds', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('takes the first captures in which every side is at rest', async () => {
    expect((await run({})).chosen).toEqual([1]);
    expect((await run({ changesAt: [100, 300, 600] })).chosen).toEqual([4]);
    expect((await run({}, {})).chosen).toEqual([1, 1]);
    expect((await run({ changesAt: [100, 400] }, {})).chosen).toEqual([3, 3]);
    expect((await run({}, { changesAt: [100, 400], loadsAt: 5000 })).chosen).toEqual([3, 3]);
  });

  it('takes the last captures when a page never rests', async () => {
    const alone = await run({ neverRests: true });
    expect(alone.chosen).toEqual([12]);
    expect((await run({ neverRests: true }, { neverRests: true })).chosen).toEqual([12, 12]);
    expect((await run({ neverRests: true }, { loadsAt: 5000 })).chosen).toEqual([12, 12]);
    expect((await run({}, { neverRests: true, loadsAt: 5000 })).chosen).toEqual([12, 12]);
  });

  it('ends with a capture that failed', async () => {
    expect((await run({ neverRests: true, failsAt: 4 })).chosen).toEqual([4]);
    const both = await run({ neverRests: true }, { neverRests: true, failsAt: 4 });
    expect(both.chosen).toEqual([4, 4]);
  });

  it('captures sides that are close to each other at the same moment', async () => {
    const { chosen, starts } = await run({}, { loadsAt: 200, changesAt: [100] });
    expect(chosen).toEqual([2, 2]);
    const [early = [], late = []] = starts;
    expect(early.slice(1)).toEqual(late.slice(1).map((start) => start + 200));
    expect((late[2] ?? 0) - (late[1] ?? 0)).toBe(CAPTURE_GAP_MS + 10);
  });

  it('shows both sides at the same time after they loaded when one of them is late', async () => {
    const late = { ...page, loadsAt: 4000 };
    for (const { chosen, looks, apart } of [await run(page, late), await run(late, page)]) {
      expect(chosen).toEqual([2, 2]);
      expect(looks).toEqual([1, 1]);
      expect(apart).toBe(0);
    }
  });

  // A capture that waits for the computer misses the time in between.
  for (const stalled of [0, 1, 2])
    for (const loadsAt of [-4000, 0, 4000])
      for (const ms of [1200, 2700, 5000])
        it(`compares the same state when capture ${stalled} takes ${ms} ms and the other side loads ${loadsAt} ms later`, async () => {
          const { looks, apart } = await run(
            { ...page, stalls: { [stalled]: ms }, loadsAt: Math.max(0, -loadsAt) },
            { ...page, loadsAt: Math.max(0, loadsAt) },
          );
          expect(looks[0]).toBe(looks[1]);
          // A page that waits for the other one is captured once per second after the limit.
          expect(apart).toBeLessThanOrEqual(ms > 3000 ? 1010 : CAPTURE_GAP_MS + 10);
        });

  it('does not hold a side when the other one has failed', async () => {
    for (const throwsAt of [0, 1]) {
      const { chosen, starts } = await run({ loadsAt: 1000, throwsAt }, { neverRests: true });
      expect(chosen).toEqual([undefined, undefined]);
      expect(starts[1]?.length).toBeLessThan(9);
    }
  });
});

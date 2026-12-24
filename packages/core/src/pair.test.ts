import { describe, expect, it } from 'vitest';
import { pairCaptures } from './pair.js';

describe('pairCaptures', () => {
  it.each([
    [false, false, false],
    [true, false, true],
    [false, true, true],
    [true, true, true],
  ])('answers both sides the same for %s and %s', async (base, head, expected) => {
    const pair = pairCaptures();
    const answers = await Promise.all([pair.eitherMoved(base), pair.eitherMoved(head)]);
    expect(answers).toEqual([expected, expected]);
  });

  it('keeps the rounds apart', async () => {
    const pair = pairCaptures();
    const side = async (moves: boolean[]) => {
      let rounds = 0;
      for (const moved of moves) {
        rounds += 1;
        if (!(await pair.eitherMoved(moved))) break;
      }
      return rounds;
    };
    expect(await Promise.all([side([true, false, false]), side([false, true, false])])).toEqual([
      3, 3,
    ]);
  });

  it('does not hold a side when the other one has ended', async () => {
    const pair = pairCaptures();
    const waiting = pair.eitherMoved(true);
    pair.leave();
    expect(await waiting).toBe(true);
    expect(await pair.eitherMoved(false)).toBe(false);
    expect(await pair.eitherMoved(true)).toBe(true);
  });
});

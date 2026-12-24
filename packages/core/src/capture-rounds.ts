/** The pause between two captures of a page. */
export const CAPTURE_GAP_MS = 250;

type RoundResult = {
  /** The page differs from the capture before. */
  moved: boolean;
  /** This side takes no more captures. */
  last: boolean;
};

export type CaptureRounds = {
  /**
   * Reports the capture of a round and waits until the next one is due. Returns false when the
   * page needs no more captures. Round 0 is the first capture, which counts as moved.
   */
  next: (round: number, result: RoundResult) => Promise<boolean>;
  /** The round to compare, or undefined when a side has failed. */
  chosen: () => number | undefined;
  /** Each side calls it when it ends, so that an error does not hold the other side. */
  leave: () => void;
};

function signal() {
  let set: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => {
    set = resolve;
  });
  return { set, reached };
}

/**
 * Finds the captures that a check compares. Both sides take the first round in which no page has
 * moved, or the first one that is the last round of a side. A round shows both pages at about the
 * same time after they loaded, also when one server answers later. So neither side waits long for
 * the other one: its page would go on, and end in a later state with more messages and requests.
 */
export function captureRounds(sides: number): CaptureRounds {
  const rounds: { results: RoundResult[]; met: ReturnType<typeof signal> }[] = [];
  const ended = signal();
  let hasEnded = false;
  let chosen: number | undefined;
  const end = (round?: number) => {
    if (hasEnded) return;
    hasEnded = true;
    chosen = round;
    ended.set();
  };
  const pause = () => new Promise<void>((resolve) => setTimeout(resolve, CAPTURE_GAP_MS));

  return {
    next: async (number, result) => {
      const round = (rounds[number] ??= { results: [], met: signal() });
      round.results.push(result);
      if (round.results.length === sides) {
        const atRest = round.results.every(({ moved }) => !moved);
        if (atRest || round.results.some(({ last }) => last)) end(number);
        round.met.set();
      }
      if (result.last) {
        await ended.reached;
        return false;
      }
      // Sides that are close to each other start the next round at the same moment, so a clock
      // shows the same time on both. A side that is further ahead goes on alone.
      const met = round.met.reached.then(() => true);
      const alone = Promise.race([ended.reached, pause()]).then(() => false);
      if ((await Promise.race([met, alone])) && !hasEnded)
        await Promise.race([ended.reached, pause()]);
      return !hasEnded;
    },
    chosen: () => chosen,
    leave: () => end(),
  };
}

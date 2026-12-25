import { answerWithin } from './time-limit.js';

/** The pause between two captures of a page. */
export const CAPTURE_GAP_MS = 250;
/** A page that still moves by then keeps its last capture. */
const REPEAT_LIMIT_MS = 3000;
/** The pause from then on, for a page at rest that waits for the other side. */
const WAITING_GAP_MS = 1000;

/** Times count from the moment at which the page loaded. */
type Capture = {
  start: number;
  end: number;
  /** The page differs from the capture before. The first capture counts as moved. */
  moved: boolean;
  /** This side takes no more captures. */
  failed?: boolean;
};

type Taken = Capture & {
  number: number;
  /** The end of the capture before. A page at rest has looked the same from then to `start`. */
  since: number;
  last: boolean;
};

export type SideCaptures = {
  /** Reports a capture and waits until the next one is due. Returns false when no more are needed. */
  next: (capture: Capture) => Promise<boolean>;
  /** The number of the capture to compare, or undefined when a side has failed. */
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

const sameMoment = (a: Taken, b: Taken) => a.start >= b.since && b.start >= a.since;

/** Sides that take their captures in step show the same time of day in captures of one number. */
const inStep = (a: Taken, b: Taken) => a.number === b.number && sameMoment(a, b);

const distance = (a: Taken, b: Taken) => (inStep(a, b) ? 0 : Math.abs(a.start - b.start));

const closest = (captures: Taken[], to: Taken): Taken | undefined =>
  [...captures].sort((a, b) => distance(a, to) - distance(b, to))[0];

/** Looks for the captures to compare after a side has taken one more. */
function findPair(own: Taken[], other: Taken[]): [Taken, Taken] | undefined {
  const latest = own.at(-1);
  const theirs = other.at(-1);
  if (!latest || !theirs) return undefined;
  if (!latest.moved) {
    const atRest = other.filter((capture) => !capture.moved && sameMoment(capture, latest));
    const match = closest(atRest, latest);
    if (match) return [latest, match];
  }
  // A side that takes no more captures waits until the other one has come to that moment.
  for (const [final, captures, newest] of [
    [latest, other, theirs],
    [theirs, own, latest],
  ] as const) {
    if (!final.last) continue;
    const match = closest(captures, final);
    if (match && (inStep(match, final) || newest.last || newest.start >= final.start))
      return [final, match];
  }
  return undefined;
}

/**
 * Finds the captures that a check compares, one per side. They are the first ones that show both
 * pages at rest at the same time after they loaded. Counting the captures would not be enough: one
 * server can answer later, and a busy computer can hold up a capture for seconds. A page that goes
 * on ends in a later state with more messages. If a page never rests, its last capture counts.
 */
export function captureRounds(sides: 1 | 2): Record<'base' | 'head', SideCaptures> {
  const base: Taken[] = [];
  // A page without a second side is compared with itself.
  const head = sides === 1 ? base : [];
  const rounds: ReturnType<typeof signal>[] = [];
  const ended = signal();
  let hasEnded = false;
  let pair: [Taken, Taken] | undefined;
  const end = (found?: [Taken, Taken]) => {
    if (hasEnded) return;
    hasEnded = true;
    pair = found;
    ended.set();
  };
  const capturesOf = (own: Taken[], other: Taken[]): SideCaptures => ({
    next: async (capture) => {
      const number = own.length;
      const since = own.at(-1)?.end ?? capture.start;
      const latest: Taken = { ...capture, number, since, last: false };
      own.push(latest);
      const limit = (own[0]?.end ?? 0) + REPEAT_LIMIT_MS;
      const late = own.filter(({ start }) => start >= limit).length;
      // One late change can be the end of the movement. The second one ends the captures, and the
      // capture before the limit counts too.
      const moves = own.slice(-1 - late).filter(({ moved }) => moved).length;
      latest.last = Boolean(capture.failed) || (late > 0 && capture.moved && moves > 1);
      const found = findPair(own, other);
      if (found) end(found);
      const round = (rounds[number] ??= signal());
      if (other.length > number) round.set();
      if (latest.last) {
        await ended.reached;
        return false;
      }
      // Sides that are close to each other start the next capture at the same moment, so a clock
      // shows the same time on both. A side that is further ahead goes on alone.
      const pauseMs = late > 0 && !capture.moved ? WAITING_GAP_MS : CAPTURE_GAP_MS;
      const met = round.reached.then(() => true);
      const alone = answerWithin(ended.reached, pauseMs).then(() => false);
      if (await Promise.race([met, alone])) await answerWithin(ended.reached, pauseMs);
      return !hasEnded;
    },
    chosen: () => pair?.find((capture) => own.includes(capture))?.number,
    leave: () => end(),
  });
  return { base: capturesOf(base, head), head: capturesOf(head, base) };
}

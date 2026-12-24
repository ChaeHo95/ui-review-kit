/**
 * Lets the two sides of a check decide together whether to capture again. When one side still
 * moves, both take another capture, so both end in the same round and show the same state.
 */
export function pairCaptures(): {
  /** Resolves once both sides have answered, with true when either of them moved. */
  eitherMoved: (moved: boolean) => Promise<boolean>;
  /** Tells the other side to go on alone. Each side calls it when it ends, also after an error. */
  leave: () => void;
} {
  let waiting: { moved: boolean; answer: (moved: boolean) => void } | undefined;
  let alone = false;
  return {
    eitherMoved: (moved) => {
      if (alone) return Promise.resolve(moved);
      if (!waiting) {
        return new Promise((resolve) => {
          waiting = { moved, answer: resolve };
        });
      }
      const either = waiting.moved || moved;
      waiting.answer(either);
      waiting = undefined;
      return Promise.resolve(either);
    },
    leave: () => {
      alone = true;
      waiting?.answer(waiting.moved);
      waiting = undefined;
    },
  };
}

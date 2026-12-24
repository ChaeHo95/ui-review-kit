import os from 'node:os';

export const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

/**
 * Saves the files of a run in one piece. Without a listener, Ctrl+C ends the process between two
 * files and the captures of the whole run are lost. The process ends right after the work instead.
 * A signal that something else already listens for is left to that listener.
 */
export function finishBeforeStop<T>(work: () => T): T {
  const stop = (signal: NodeJS.Signals) => process.exit(128 + os.constants.signals[signal]);
  const signals = STOP_SIGNALS.filter((signal) => process.listenerCount(signal) === 0);
  for (const signal of signals) process.on(signal, stop);
  try {
    return work();
  } finally {
    // The event loop reports a signal of the meantime between these two turns.
    setImmediate(() =>
      setImmediate(() => {
        for (const signal of signals) process.off(signal, stop);
      }),
    );
  }
}

import { afterEach, expect, it, vi } from 'vitest';
import { finishBeforeStop } from './stop-signals.js';

const send = (signal: NodeJS.Signals) => process.kill(process.pid, signal);
const listeners = () => ['SIGINT', 'SIGTERM', 'SIGHUP'].map((name) => process.listenerCount(name));

afterEach(() => {
  vi.restoreAllMocks();
});

// Windows ends a process at once when another one sends it a signal.
it.skipIf(process.platform === 'win32')(
  'finishes the work before a signal ends the process',
  async () => {
    const before = listeners();
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    for (const [signal, code] of [
      ['SIGINT', 130],
      ['SIGTERM', 143],
      ['SIGHUP', 129],
    ] as const) {
      const saved = finishBeforeStop(() => {
        send(signal);
        // Without a listener the process would end here.
        const until = performance.now() + 30;
        while (performance.now() < until);
        return 'saved';
      });
      expect(saved).toBe('saved');
      expect(exit).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(code));
      await vi.waitFor(() => expect(listeners()).toEqual(before));
      exit.mockClear();
    }
  },
);

it('removes its listeners after an error and leaves a signal with a listener alone', async () => {
  const own = vi.fn();
  process.on('SIGTERM', own);
  try {
    const before = listeners();
    expect(() =>
      finishBeforeStop(() => {
        expect(process.listenerCount('SIGTERM')).toBe(before[1]);
        throw new Error('full disk');
      }),
    ).toThrow('full disk');
    await vi.waitFor(() => expect(listeners()).toEqual(before));
  } finally {
    process.off('SIGTERM', own);
  }
});

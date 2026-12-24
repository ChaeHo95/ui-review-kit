import { describe, expect, it } from 'vitest';
import { answerWithin, endWithin } from './time-limit.js';

const never = () => new Promise<string>(() => undefined);
const fail = () => Promise.reject(new Error('broken'));
const tooLate = () => new Error('too late');

describe('endWithin', () => {
  it('returns the result, passes an error on and rejects after the limit', async () => {
    await expect(endWithin(Promise.resolve('done'), 1000, tooLate)).resolves.toBe('done');
    await expect(endWithin(fail(), 1000, tooLate)).rejects.toThrow('broken');
    await expect(endWithin(never(), 5, tooLate)).rejects.toThrow('too late');
    await expect(endWithin(never(), 5)).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('keeps an error that comes after the limit from ending the process', async () => {
    const unhandled: unknown[] = [];
    const record = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', record);
    try {
      const late = new Promise<string>((_resolve, reject) => {
        setTimeout(() => reject(new Error('page closed')), 15);
      });
      await expect(endWithin(late, 5, tooLate)).rejects.toThrow('too late');
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', record);
    }
  });
});

describe('answerWithin', () => {
  it('returns undefined for an error and after the limit', async () => {
    await expect(answerWithin(Promise.resolve('done'), 1000)).resolves.toBe('done');
    await expect(answerWithin(fail(), 1000)).resolves.toBeUndefined();
    await expect(answerWithin(never(), 5)).resolves.toBeUndefined();
  });
});

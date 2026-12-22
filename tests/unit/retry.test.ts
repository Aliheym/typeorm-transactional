import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RetryOptions } from '../../src/options';
import { delayBeforeRetry } from '../../src/retry';

const delayAfterFailing = (
  retry: number | RetryOptions,
  { number = 1, lostToConflict = true } = {},
) => delayBeforeRetry({ number, error: new Error('failed'), settings: { retry }, lostToConflict });

describe('delayBeforeRetry', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('counts the first run as an attempt', () => {
    expect(delayAfterFailing(3, { number: 2 })).toBeTypeOf('number');
    expect(delayAfterFailing(3, { number: 3 })).toBeUndefined();
    expect(delayAfterFailing(1, { number: 1 })).toBeUndefined();
  });

  it('lets `on` replace the conflict check in both directions', () => {
    const always = { attempts: 2, on: () => true };
    const never = { attempts: 2, on: () => false };

    expect(delayAfterFailing(always, { lostToConflict: false })).toBeTypeOf('number');
    expect(delayAfterFailing(never, { lostToConflict: true })).toBeUndefined();
  });

  it('doubles the longest default delay with every attempt, up to a second', () => {
    vi.spyOn(Math, 'random').mockReturnValue(1);

    const delays = [1, 2, 3, 10].map((number) => delayAfterFailing(20, { number }));

    expect(delays).toEqual([50, 100, 200, 1_000]);
  });

  it('does not retry when `on` or `delay` throws, or when `delay` returns no number', () => {
    const fail = () => {
      throw new Error('broken option');
    };
    const returnPromise = (async () => 100) as unknown as () => number;

    expect(delayAfterFailing({ attempts: 2, on: fail })).toBeUndefined();
    expect(delayAfterFailing({ attempts: 2, delay: fail })).toBeUndefined();
    expect(delayAfterFailing({ attempts: 2, delay: returnPromise })).toBeUndefined();
  });
});

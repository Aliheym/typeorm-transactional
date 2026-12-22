import { describe, expect, it } from 'vitest';

import { causeChainOf } from '../../src/error-causes';

describe('causeChainOf', () => {
  it('lists an error and each cause below it', () => {
    const root = new Error('deadlock detected');
    const middle = new Error('could not move the stock', { cause: root });
    const top = new Error('order failed', { cause: middle });

    expect(causeChainOf(top)).toEqual([top, middle, root]);
  });

  it('stops when the causes form a circle', () => {
    const first = new Error('first');
    const second = new Error('second', { cause: first });
    first.cause = second;

    expect(causeChainOf(first)).toEqual([first, second]);
  });

  it('leaves out what is not an object', () => {
    const thrownString = 'nothing to follow';
    const withStringCause = new Error('failed', { cause: thrownString });

    expect(causeChainOf(thrownString)).toEqual([]);
    expect(causeChainOf(withStringCause)).toEqual([withStringCause]);
  });
});

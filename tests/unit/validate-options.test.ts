import { describe, expect, it } from 'vitest';

import { InvalidOptionError } from '../../src/errors';
import type { TransactionOptions } from '../../src/options';
import { assertValidOptions } from '../../src/validate-options';

const optionsWith = (isolationLevel: unknown) => ({ isolationLevel }) as TransactionOptions;

describe('assertValidOptions', () => {
  it('treats a null isolation level as unset', () => {
    expect(() => assertValidOptions(optionsWith(null))).not.toThrow();
  });

  it('rejects a value that is not a string with InvalidOptionError', () => {
    expect(() => assertValidOptions(optionsWith(3))).toThrow(InvalidOptionError);
  });

  it('rejects a 0.x spelling with the 1.0 spelling in the message', () => {
    expect(() => assertValidOptions(optionsWith('SERIALIZABLE'))).toThrow("'serializable'");
  });
});

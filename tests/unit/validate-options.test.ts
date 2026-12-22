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

  it.each([1, 3, { attempts: 3 }, { attempts: 3, delay: 0 }, null])(
    'accepts retry: %j',
    (retry) => {
      expect(() => assertValidOptions({ retry } as TransactionOptions)).not.toThrow();
    },
  );

  it.each([
    0,
    -1,
    1.5,
    Number.POSITIVE_INFINITY,
    '3',
    true,
    {},
    { attempts: 0 },
    { attempts: 3, delay: '100' },
    { attempts: 3, delay: -1 },
    { attempts: 3, on: 'deadlock' },
  ])('rejects retry: %j with InvalidOptionError', (retry) => {
    expect(() => assertValidOptions({ retry } as unknown as TransactionOptions)).toThrow(
      InvalidOptionError,
    );
  });
});

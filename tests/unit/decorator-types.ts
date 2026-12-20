import { SkipTransactional, Transactional, wrapInTransaction } from '../../src';

@Transactional({ exclude: ['label'] })
export class StandardDecorators {
  @Transactional('analytics', { propagation: 'requiresNew' })
  async write(value: string) {
    return value;
  }

  // @ts-expect-error: a method that doesn't return a promise can't be @Transactional()
  @Transactional()
  label() {
    return 'label';
  }

  @SkipTransactional()
  describe() {
    return 'any return type';
  }
}

const overloaded: {
  (value: string): Promise<string>;
  (value: number): Promise<number>;
} = async (value: string | number) => value as never;

export const wrapped: typeof overloaded = wrapInTransaction(overloaded);

// @ts-expect-error: wrapInTransaction() takes only promise-returning functions
wrapInTransaction(() => 'not a promise');

import { SkipTransactional, Transactional } from '../../../src';

@Transactional()
export class LegacyDecorators {
  @Transactional({ propagation: 'nested' })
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

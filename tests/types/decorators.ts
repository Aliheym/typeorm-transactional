import { SkipTransactional, Transactional } from 'typeorm-transactional';

@Transactional({ exclude: ['label'] })
export class Orders {
  @Transactional('analytics', { propagation: 'nested' })
  async place(item: string) {
    return item;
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

export const placed: Promise<string> = new Orders().place('piano');

import type { DataSource } from 'typeorm';
import { afterEach, describe, expect, it } from 'vitest';

import type { TransactionOptions } from '../../src/options';
import { disableTransactional, enableTransactional } from '../../src/setup';
import { Transaction } from '../../src/transaction';

const fakeDataSource = () =>
  ({
    options: { type: 'postgres' },
    createQueryRunner: () => undefined,
    createEntityManager: () => ({ transaction: async () => undefined }),
    manager: { transaction: async () => undefined },
  }) as unknown as DataSource;

describe('Transaction settings', () => {
  const dataSource = fakeDataSource();

  afterEach(() => disableTransactional(dataSource));

  it('treats a null option as unset, so the DataSource default applies', () => {
    enableTransactional(dataSource, { isolationLevel: 'serializable' });
    const options = { isolationLevel: null } as unknown as TransactionOptions;

    const { settings } = new Transaction(options, dataSource);

    expect(settings.isolationLevel).toBe('serializable');
  });
});

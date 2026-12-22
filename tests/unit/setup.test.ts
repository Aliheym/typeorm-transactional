import type { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';

import {
  DataSourceNameTakenError,
  enableTransactional,
  runInTransaction,
  TransactionalNotEnabledError,
  UnsupportedDataSourceError,
} from '../../src';
import { registrationOf } from '../../src/registry';
import { disableTransactionalOnceDestroyed } from '../../src/setup';

const fakeDataSource = () =>
  ({
    options: { type: 'postgres' },
    isInitialized: false,
    createQueryRunner: () => undefined,
    destroy: async () => undefined,
    createEntityManager: () => ({ transaction: async () => undefined }),
    manager: { transaction: async () => undefined },
  }) as unknown as DataSource & { isInitialized: boolean };

describe('setup', () => {
  it('rejects a transactional call before running it when no DataSource is enabled', async () => {
    let ran = false;

    await expect(
      runInTransaction(() => {
        ran = true;
      }),
    ).rejects.toBeInstanceOf(TransactionalNotEnabledError);
    expect(ran).toBe(false);
  });

  it('refuses MongoDB DataSources', () => {
    const mongo = { options: { type: 'mongodb' } } as DataSource;

    expect(() => enableTransactional(mongo)).toThrow(UnsupportedDataSourceError);
  });
});

describe('DataSource names', () => {
  it('refuses a name that two initialized DataSources were enabled under', async () => {
    const first = fakeDataSource();
    const second = fakeDataSource();
    enableTransactional(first, { name: 'shared' });
    enableTransactional(second, { name: 'shared' });
    first.isInitialized = true;
    second.isInitialized = true;

    await expect(runInTransaction(() => {}, { dataSource: 'shared' })).rejects.toBeInstanceOf(
      DataSourceNameTakenError,
    );
  });
});

describe('disableTransactionalOnceDestroyed()', () => {
  it('keeps the DataSource enabled until it is destroyed, once', async () => {
    const dataSource = fakeDataSource();
    dataSource.isInitialized = true;
    enableTransactional(dataSource, { name: 'closing' });

    disableTransactionalOnceDestroyed(dataSource);
    expect(registrationOf(dataSource)).toBeDefined();

    await dataSource.destroy();
    expect(registrationOf(dataSource)).toBeUndefined();

    enableTransactional(dataSource, { name: 'closing' });
    await dataSource.destroy();
    expect(registrationOf(dataSource)).toBeDefined();
  });
});

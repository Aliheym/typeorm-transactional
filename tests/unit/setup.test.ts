import type { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import {
  DataSourceNameTakenError,
  disableTransactional,
  type EnableTransactionalOptions,
  enableTransactional,
  InvalidOptionError,
  runInTransaction,
  TransactionalNotEnabledError,
  TransactionBeginError,
  UnknownDataSourceError,
  UnsupportedDataSourceError,
} from '../../src';
import { registrationOf } from '../../src/registry';
import { disableTransactionalOnceDestroyed } from '../../src/setup';
import { fakeDataSource } from './fake-data-source';

describe('setup', () => {
  it('rejects a default it does not know when enabling, instead of ignoring it', () => {
    const misspelled = { isolation: 'serializable' } as EnableTransactionalOptions;

    expect(() => enableTransactional(fakeDataSource(), misspelled)).toThrow(InvalidOptionError);
  });

  it('rejects a transactional call before running it when no DataSource is enabled', async () => {
    let ran = false;

    await expect(
      runInTransaction(() => {
        ran = true;
      }),
    ).rejects.toBeInstanceOf(TransactionalNotEnabledError);
    expect(ran).toBe(false);
  });

  it('rejects a call that passes a DataSource with no transactions enabled, before running it', async () => {
    const enabled = fakeDataSource();
    enableTransactional(enabled);
    const work = vi.fn();

    const outcome = runInTransaction(work, { dataSource: fakeDataSource() });

    await expect(outcome).rejects.toBeInstanceOf(UnknownDataSourceError);
    expect(work).not.toHaveBeenCalled();
    disableTransactional(enabled);
  });

  it('keeps using an EntityManager method that was replaced before transactions were enabled', async () => {
    const dataSource = fakeDataSource();
    const save = vi.fn(async () => 'saved');
    class Manager {
      async transaction() {}

      async save() {}
    }
    const manager = Object.assign(new Manager(), { save }) as unknown as DataSource['manager'];
    Object.assign(dataSource, { manager });

    enableTransactional(dataSource);
    await manager.save({});
    disableTransactional(dataSource);

    expect(save).toHaveBeenCalledTimes(1);
    expect(manager.save).toBe(save);
  });

  it('refuses readOnly on a database it cannot enforce it on, before writing anything', async () => {
    const query = vi.fn();
    const mssql = {
      ...fakeDataSource(),
      options: { type: 'mssql' },
      createQueryRunner: () => ({ query, transactionDepth: 0, release: async () => undefined }),
    } as unknown as DataSource;
    enableTransactional(mssql);

    const outcome = runInTransaction(() => mssql.createQueryRunner().query('INSERT'), {
      readOnly: true,
    });

    await expect(outcome).rejects.toBeInstanceOf(TransactionBeginError);
    await expect(outcome).rejects.toThrow('readOnly transactions are not supported on mssql');
    expect(query).not.toHaveBeenCalled();
    disableTransactional(mssql);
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

  it('disables a DataSource that is not initialized right away', () => {
    const dataSource = fakeDataSource();
    enableTransactional(dataSource, { name: 'closed' });

    disableTransactionalOnceDestroyed(dataSource);

    expect(registrationOf(dataSource)).toBeUndefined();
  });
});

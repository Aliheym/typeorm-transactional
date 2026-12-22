import type { EntityManager } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  AmbiguousDataSourceError,
  currentTransaction,
  disableTransactional,
  enableTransactional,
  runInTransaction,
} from '../../src';
import { fakeDataSource } from './fake-data-source';

const managerInsideCall = (name?: string): Promise<EntityManager | undefined> =>
  runInTransaction(() => currentTransaction(name)?.manager);

describe('currentTransaction().manager before the first query', () => {
  const orders = fakeDataSource();
  const analytics = fakeDataSource();

  beforeEach(() => enableTransactional(orders, { name: 'orders' }));

  afterEach(() => {
    disableTransactional(orders);
    disableTransactional(analytics);
  });

  it('belongs to the only DataSource', async () => {
    expect(await managerInsideCall()).toBe(orders.manager);
  });

  it('throws when it could belong to several DataSources', async () => {
    enableTransactional(analytics, { name: 'analytics' });

    await expect(managerInsideCall()).rejects.toBeInstanceOf(AmbiguousDataSourceError);
  });

  it('belongs to the DataSource passed by name', async () => {
    enableTransactional(analytics, { name: 'analytics' });

    expect(await managerInsideCall('analytics')).toBe(analytics.manager);
  });
});

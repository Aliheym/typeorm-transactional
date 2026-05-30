/**
 * NESTED propagation must isolate a failed inner block via a SAVEPOINT while
 * the enclosing transaction continues — the behaviour the README documents and
 * that distinguishes NESTED from REQUIRES_NEW.
 *
 * Runs on the pure-JS `sqljs` driver (in-memory), so it needs no Docker — unlike
 * the Postgres-backed suite. SAVEPOINT support is exercised through TypeORM's
 * shared sqlite query-runner.
 */
import 'reflect-metadata';
import { DataSource, EntitySchema } from 'typeorm';

import {
  Propagation,
  addTransactionalDataSource,
  deleteDataSourceByName,
  initializeTransactionalContext,
  runInTransaction,
} from '../src';

interface ItemShape {
  id: number;
  tag: string;
}

const Item = new EntitySchema<ItemShape>({
  name: 'Item',
  tableName: 'items',
  columns: {
    id: { type: 'integer', primary: true },
    tag: { type: 'text' },
  },
});

describe('Propagation.NESTED on a single sqlite connection', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    initializeTransactionalContext();
    dataSource = new DataSource({
      type: 'sqljs',
      autoSave: false,
      entities: [Item],
      synchronize: true,
    });
    await dataSource.initialize();
    addTransactionalDataSource(dataSource);
  });

  beforeEach(async () => {
    await dataSource.getRepository(Item).clear();
  });

  afterAll(async () => {
    await dataSource.destroy();
    deleteDataSourceByName('default');
  });

  it('rolls back only the failing NESTED block; the parent transaction commits', async () => {
    const repo = dataSource.getRepository(Item);

    await runInTransaction(async () => {
      await repo.save({ id: 1, tag: 'outer' });
      try {
        await runInTransaction(
          async () => {
            await repo.save({ id: 2, tag: 'inner-should-rollback' });
            throw new Error('inner boom');
          },
          { propagation: Propagation.NESTED },
        );
      } catch {
        // swallow — only the inner savepoint should roll back
      }
      await repo.save({ id: 3, tag: 'outer-after' });
    });

    const tags = (await repo.find()).map((row) => row.tag).sort();
    expect(tags).toEqual(['outer', 'outer-after']);
  });

  it('commits a successful NESTED block within the parent transaction', async () => {
    const repo = dataSource.getRepository(Item);

    await runInTransaction(async () => {
      await repo.save({ id: 1, tag: 'outer' });
      await runInTransaction(
        async () => {
          await repo.save({ id: 2, tag: 'inner-ok' });
        },
        { propagation: Propagation.NESTED },
      );
    });

    const tags = (await repo.find()).map((row) => row.tag).sort();
    expect(tags).toEqual(['inner-ok', 'outer']);
  });

  it('NESTED without an active transaction behaves like REQUIRED (new transaction)', async () => {
    const repo = dataSource.getRepository(Item);

    await runInTransaction(
      async () => {
        await repo.save({ id: 1, tag: 'solo' });
      },
      { propagation: Propagation.NESTED },
    );

    expect((await repo.find()).map((row) => row.tag)).toEqual(['solo']);
  });

  it('contrast: default REQUIRED does NOT isolate — the failed item commits with the batch', async () => {
    const repo = dataSource.getRepository(Item);

    await runInTransaction(async () => {
      await repo.save({ id: 1, tag: 'outer' });
      try {
        await runInTransaction(async () => {
          await repo.save({ id: 2, tag: 'inner-not-isolated' });
          throw new Error('inner boom');
        });
      } catch {
        // swallow
      }
      await repo.save({ id: 3, tag: 'outer-after' });
    });

    // With REQUIRED the inner write joins the parent transaction and is committed.
    const tags = (await repo.find()).map((row) => row.tag).sort();
    expect(tags).toEqual(['inner-not-isolated', 'outer', 'outer-after']);
  });
});

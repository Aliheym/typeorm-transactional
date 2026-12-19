import { DataSource } from 'typeorm';
import {
  addTransactionalDataSource,
  initializeTransactionalContext,
  Propagation,
  runInTransaction,
  StorageDriver,
} from '../src';

import { User } from './entities/User.entity';
import { Counter } from './entities/Counter.entity';

import { getCurrentTransactionId } from './utils';

const dataSource: DataSource = new DataSource({
  type: 'postgres',
  host: 'localhost',
  port: 5435,
  username: 'postgres',
  password: 'postgres',
  database: 'test',
  entities: [User, Counter],
  synchronize: true,
});

const storageDriver =
  process.env.TEST_STORAGE_DRIVER && process.env.TEST_STORAGE_DRIVER in StorageDriver
    ? StorageDriver[process.env.TEST_STORAGE_DRIVER as keyof typeof StorageDriver]
    : StorageDriver.CLS_HOOKED;

initializeTransactionalContext({ storageDriver });

addTransactionalDataSource(dataSource);

const signal = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};

beforeAll(async () => {
  await dataSource.initialize();
});

afterAll(async () => {
  await dataSource.createEntityManager().clear(Counter);
  await dataSource.destroy();
});

describe('Overlapping work inside one transaction', () => {
  it('keeps concurrent REQUIRES_NEW transactions apart from each other and from the outer one', async () => {
    const secondStarted = signal();
    const firstRead = signal();

    await runInTransaction(async () => {
      const outer = await getCurrentTransactionId(dataSource);

      const [first, second] = await Promise.all([
        runInTransaction(
          async () => {
            await secondStarted.promise;
            const id = await getCurrentTransactionId(dataSource);
            firstRead.resolve();
            return id;
          },
          { propagation: Propagation.REQUIRES_NEW },
        ),
        runInTransaction(
          async () => {
            const id = await getCurrentTransactionId(dataSource);
            secondStarted.resolve();
            await firstRead.promise;
            return id;
          },
          { propagation: Propagation.REQUIRES_NEW },
        ),
      ]);

      const outerAfter = await getCurrentTransactionId(dataSource);

      expect(first).toBeTruthy();
      expect(second).toBeTruthy();
      expect(first).not.toBe(second);
      expect(first).not.toBe(outer);
      expect(second).not.toBe(outer);
      expect(outerAfter).toBe(outer);
    });
  });

  it('keeps a sibling in the transaction while a NOT_SUPPORTED call is in flight', async () => {
    const notSupportedStarted = signal();
    const siblingRead = signal();

    await runInTransaction(async () => {
      const outer = await getCurrentTransactionId(dataSource);

      const [, sibling] = await Promise.all([
        runInTransaction(
          async () => {
            notSupportedStarted.resolve();
            await siblingRead.promise;
          },
          { propagation: Propagation.NOT_SUPPORTED },
        ),
        (async () => {
          await notSupportedStarted.promise;
          const id = await getCurrentTransactionId(dataSource);
          siblingRead.resolve();
          return id;
        })(),
      ]);

      expect(sibling).toBe(outer);
    });
  });
});

import { DataSource, EntitySchema } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect } from 'vitest';

import { database, type Observer } from './support/database';
import { added, scenario } from './support/intent';
import { Abort, expectTransactionalError, swallowAbort } from './support/outcomes';
import { subject } from './support/subject';

const { runInTransaction, currentTransaction, afterCommit } = subject;

interface Entry {
  id: number;
  label: string;
}

const EntrySchema = new EntitySchema<Entry>({
  name: 'Entry',
  tableName: 'ledger',
  columns: {
    id: { type: Number, primary: true, generated: 'increment' },
    label: { type: String, unique: true },
  },
});

const databaseName = `semantics_replaced_${process.pid}`;
const dataSources: DataSource[] = [];
let dataSource: DataSource;
let observer: Observer;

const createDataSource = () => {
  const created = new DataSource({
    ...database.dataSourceOptions(databaseName),
    entities: [EntrySchema],
    synchronize: true,
  });
  dataSources.push(created);

  return created;
};

// What a Nest dataSourceFactory or a per-test app does: create the DataSource, enable it, initialize it.
const startApp = async () => {
  const created = createDataSource();
  subject.enableTransactional(created, 'default');
  await created.initialize();

  return created;
};

beforeAll(async () => {
  await database.createDatabase(databaseName);

  const earlierApp = await startApp();
  await earlierApp.destroy();

  dataSource = await startApp();
  observer = await database.connectObserver(databaseName);
});

beforeEach(() => observer.truncate());

afterAll(async () => {
  await observer.close();
  await dataSource.destroy();
  for (const created of dataSources) subject.disableTransactional(created);
  await database.dropDatabase(databaseName);
});

const write = (label: string) => dataSource.getRepository(EntrySchema).insert({ label });

describe('one live DataSource, after an earlier one with the same name was destroyed', () => {
  scenario(
    'S09',
    'currentTransaction().manager works before the first query, as with a single DataSource',
    added('§8'),
    async () => {
      const result = await runInTransaction(() =>
        currentTransaction()?.manager.query("SELECT 'ok' AS status"),
      );

      expect(result).toEqual([{ status: 'ok' }]);
    },
  );

  scenario(
    'S10',
    'an inner call asking for a stricter isolation level is still rejected, as with a single DataSource (I03)',
    added('§6'),
    async () => {
      const outcome = runInTransaction(async () => {
        await write('outer');
        await runInTransaction(() => write('inner'), { isolationLevel: 'serializable' });
      });

      await expectTransactionalError(outcome, 'IsolationLevelMismatchError');
    },
    { onlyOn: 'isolationStricterThanDefault' },
  );

  scenario(
    'S11',
    'a call that names the DataSource joins the outer transaction that has not queried yet',
    added('§8'),
    async () => {
      await swallowAbort(
        runInTransaction(async () => {
          await runInTransaction(() => write('inner'), { dataSource: 'default' });
          await write('outer');
          throw new Abort();
        }),
      );

      expect(await observer.labels()).toEqual([]);
    },
  );

  scenario(
    'S12',
    "a transaction that never queries still uses the DataSource's onHookError default",
    added('§8'),
    async () => {
      const reported: unknown[] = [];
      subject.enableTransactional(dataSource, 'default', {
        onHookError: (error: unknown) => void reported.push(error),
      } as never);
      const failure = new Error('hook failed');

      await runInTransaction(async () => {
        afterCommit(() => {
          throw failure;
        });
      });

      expect(reported).toEqual([failure]);
    },
  );
});

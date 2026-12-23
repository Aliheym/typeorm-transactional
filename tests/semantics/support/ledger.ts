import { basename } from 'node:path';
import {
  DataSource,
  EntitySchema,
  type EntitySubscriberInterface,
  EventSubscriber,
  type Repository,
} from 'typeorm';
import { afterAll, beforeAll, beforeEach, expect } from 'vitest';

import { database, type Observer } from './database';
import { type IsolationLevel, subject } from './subject';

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

const createCustomRepository = (repository: Repository<Entry>) =>
  repository.extend({
    record(label: string) {
      return this.insert({ label });
    },
  });

export class SubscriberFailure extends Error {}

const pendingFailures = { start: 0, commit: 0, rollback: 0 };

type FailingEvent = keyof typeof pendingFailures;

export const failNextTransactionStart = () => {
  pendingFailures.start += 1;
};

export const failAfterNextTransactionCommit = () => {
  pendingFailures.commit += 1;
};

export const failNextTransactionRollback = () => {
  pendingFailures.rollback += 1;
};

const failIfPending = (event: FailingEvent) => {
  if (pendingFailures[event] === 0) return;

  pendingFailures[event] -= 1;
  throw new SubscriberFailure(event);
};

class FailingTransactionEventsSubscriber implements EntitySubscriberInterface {
  afterTransactionStart() {
    failIfPending('start');
  }

  afterTransactionCommit() {
    failIfPending('commit');
  }

  beforeTransactionRollback() {
    failIfPending('rollback');
  }
}

EventSubscriber()(FailingTransactionEventsSubscriber);

type CustomEntryRepository = ReturnType<typeof createCustomRepository>;

export interface Ledger {
  dataSource: DataSource;
  repository: Repository<Entry>;
  customRepository: CustomEntryRepository;
  write(label: string): Promise<void>;
  committedLabels(): Promise<string[]>;
  isCommitted(label: string): Promise<boolean>;
  currentIsolation(): Promise<IsolationLevel>;
  failWithDatabaseError(): Promise<unknown>;
  failWithSnapshotConflict(): Promise<unknown>;
  limitLockWait(): Promise<unknown>;
}

const databaseNameFor = (ledgerName: string) => {
  const testFile = basename(expect.getState().testPath ?? 'unknown', '.test.ts');
  return `semantics_${testFile}_${ledgerName}_${process.pid}`.replace(/\W/g, '_');
};

export const useLedgers = <Name extends string>(...names: Name[]) => {
  const ledgers = Object.fromEntries(names.map((name) => [name, {}])) as Record<Name, Ledger>;
  const observers: Observer[] = [];
  const databases: string[] = [];

  beforeAll(async () => {
    for (const name of names) {
      const databaseName = databaseNameFor(name);
      await database.createDatabase(databaseName);
      databases.push(databaseName);
      const dataSource = new DataSource({
        ...database.dataSourceOptions(databaseName),
        entities: [EntrySchema],
        subscribers: [FailingTransactionEventsSubscriber],
        synchronize: true,
      });
      await dataSource.initialize();
      subject.enableTransactional(dataSource, name);

      const observer = await database.connectObserver(databaseName);
      observers.push(observer);

      const repository = dataSource.getRepository(EntrySchema);
      const query = (sql: string) => dataSource.query(sql);

      Object.assign(ledgers[name], {
        dataSource,
        repository,
        customRepository: createCustomRepository(repository),
        write: async (label: string) => {
          await repository.insert({ label });
        },
        committedLabels: observer.labels,
        isCommitted: async (label: string) => (await observer.labels()).includes(label),
        currentIsolation: () => database.currentIsolation(query),
        failWithDatabaseError: () => database.failWithError(query),
        failWithSnapshotConflict: () => database.failWithSnapshotConflict(query),
        limitLockWait: () => database.limitLockWait(query),
      } satisfies Ledger);
    }
  });

  beforeEach(async () => {
    for (const observer of observers) await observer.truncate();
  });

  afterAll(async () => {
    for (const observer of observers) await observer.close();
    for (const name of names) await ledgers[name].dataSource?.destroy();
    for (const databaseName of databases) await database.dropDatabase(databaseName);
  });

  return ledgers;
};

export const useLedger = () => useLedgers('default').default;

export const withSubscriber = async (
  { dataSource }: Ledger,
  subscriber: EntitySubscriberInterface,
  body: () => Promise<unknown>,
) => {
  dataSource.subscribers.push(subscriber);

  try {
    await body();
  } finally {
    dataSource.subscribers.splice(dataSource.subscribers.indexOf(subscriber), 1);
  }
};

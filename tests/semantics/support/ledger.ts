import { basename } from 'node:path';
import { Client } from 'pg';
import { DataSource, EntitySchema, type Repository } from 'typeorm';
import { afterAll, beforeAll, beforeEach, expect } from 'vitest';

import { addTransactionalDataSource } from './subject';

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

const connection = {
  host: process.env.TEST_DATABASE_HOST ?? 'localhost',
  port: Number(process.env.TEST_DATABASE_PORT ?? 5435),
  user: 'postgres',
  password: 'postgres',
};

const createCustomRepository = (repository: Repository<Entry>) =>
  repository.extend({
    record(label: string) {
      return this.insert({ label });
    },
  });

export type CustomEntryRepository = ReturnType<typeof createCustomRepository>;

export interface Ledger {
  dataSource: DataSource;
  repository: Repository<Entry>;
  customRepository: CustomEntryRepository;
  write(label: string): Promise<void>;
  committedLabels(): Promise<string[]>;
  isCommitted(label: string): Promise<boolean>;
}

const databaseNameFor = (ledgerName: string) => {
  const testFile = basename(expect.getState().testPath ?? 'unknown', '.test.ts');
  return `semantics_${testFile}_${ledgerName}_${process.pid}`.replace(/\W/g, '_');
};

const withAdminClient = async (run: (client: Client) => Promise<unknown>) => {
  const client = new Client({ ...connection, database: 'postgres' });
  await client.connect();
  try {
    await run(client);
  } finally {
    await client.end();
  }
};

export const useLedgers = <Name extends string>(...names: Name[]) => {
  const ledgers = Object.fromEntries(names.map((name) => [name, {}])) as Record<Name, Ledger>;
  const observers: Client[] = [];
  const databases: string[] = [];

  beforeAll(async () => {
    for (const name of names) {
      const database = databaseNameFor(name);
      await withAdminClient((admin) => admin.query(`CREATE DATABASE ${database}`));
      databases.push(database);
      const dataSource = new DataSource({
        type: 'postgres',
        host: connection.host,
        port: connection.port,
        username: connection.user,
        password: connection.password,
        database,
        entities: [EntrySchema],
        synchronize: true,
        poolSize: 20,
      });
      await dataSource.initialize();
      addTransactionalDataSource({ name, dataSource });

      const observer = new Client({ ...connection, database });
      await observer.connect();
      observers.push(observer);

      const repository = dataSource.getRepository(EntrySchema);
      const committedLabels = async () => {
        const { rows } = await observer.query<{ label: string }>(
          'SELECT label FROM ledger ORDER BY label',
        );
        return rows.map((row) => row.label);
      };

      Object.assign(ledgers[name], {
        dataSource,
        repository,
        customRepository: createCustomRepository(repository),
        write: async (label: string) => {
          await repository.insert({ label });
        },
        committedLabels,
        isCommitted: async (label: string) => (await committedLabels()).includes(label),
      } satisfies Ledger);
    }
  });

  beforeEach(async () => {
    for (const observer of observers) await observer.query('TRUNCATE ledger');
  });

  afterAll(async () => {
    for (const observer of observers) await observer.end();
    for (const name of names) await ledgers[name].dataSource?.destroy();
    await withAdminClient(async (admin) => {
      for (const database of databases) await admin.query(`DROP DATABASE IF EXISTS ${database}`);
    });
  });

  return ledgers;
};

export const useLedger = () => useLedgers('default').default;

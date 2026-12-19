import { Client } from 'pg';

import type { TestDatabase } from '../database';
import type { IsolationLevel } from '../subject';

const connection = {
  host: process.env.TEST_DATABASE_HOST ?? 'localhost',
  port: Number(process.env.TEST_DATABASE_PORT ?? 5435),
  user: 'postgres',
  password: 'postgres',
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

const isolationLevels: Record<string, IsolationLevel> = {
  'read uncommitted': 'readUncommitted',
  'read committed': 'readCommitted',
  'repeatable read': 'repeatableRead',
  serializable: 'serializable',
};

const hasCode = (code: string) => (error: unknown) =>
  (error as { code?: unknown } | undefined)?.code === code;

export const postgres: TestDatabase = {
  createDatabase: (name) => withAdminClient((admin) => admin.query(`CREATE DATABASE ${name}`)),
  dropDatabase: (name) =>
    withAdminClient((admin) => admin.query(`DROP DATABASE IF EXISTS ${name}`)),
  dataSourceOptions: (name) => ({
    type: 'postgres',
    host: connection.host,
    port: connection.port,
    username: connection.user,
    password: connection.password,
    database: name,
    poolSize: 20,
  }),
  defaultIsolation: 'readCommitted',
  connectObserver: async (name) => {
    const client = new Client({ ...connection, database: name });
    await client.connect();
    return {
      labels: async () => {
        const { rows } = await client.query<{ label: string }>(
          'SELECT label FROM ledger ORDER BY label',
        );
        return rows.map((row) => row.label);
      },
      truncate: async () => {
        await client.query('TRUNCATE ledger');
      },
      close: () => client.end(),
    };
  },
  currentIsolation: async (query) => {
    const [row] = (await query('SHOW transaction_isolation')) as {
      transaction_isolation: string;
    }[];
    const level = row && isolationLevels[row.transaction_isolation];
    if (!level) throw new Error(`unknown isolation level ${row?.transaction_isolation}`);
    return level;
  },
  failWithError: (query) => query('SELECT 1 / 0'),
  limitLockWait: (query) => query("SET LOCAL lock_timeout = '300ms'"),
  errors: {
    isAbortedTransaction: hasCode('25P02'),
    isLockTimeout: hasCode('55P03'),
    isSerializationFailure: hasCode('40001'),
    isReadOnlyViolation: hasCode('25006'),
  },
};

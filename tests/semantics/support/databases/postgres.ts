import { Client } from 'pg';

import type { DatabaseTrait, TestDatabase } from '../database';
import type { IsolationLevel } from '../subject';
import { hasCode } from './error-codes';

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

const setsIsolationLevel = (sql: unknown) =>
  typeof sql === 'string' && sql.startsWith('SET TRANSACTION ISOLATION LEVEL');

const refuseNextIsolationLevel = () => {
  const query = Client.prototype.query;

  const refuseIsolationLevel = function (this: Client, ...args: unknown[]) {
    if (!setsIsolationLevel(args[0])) return Reflect.apply(query, this, args);

    Client.prototype.query = query;

    return Reflect.apply(query, this, ['SET TRANSACTION ISOLATION LEVEL refused']);
  };

  Client.prototype.query = refuseIsolationLevel as typeof query;
};

const traits = new Set<DatabaseTrait>([
  'abortsTransactionOnStatementError',
  'connectionPool',
  'queryStreams',
  'isolationStricterThanDefault',
  'enforcedReadOnly',
  'replication',
]);

export const postgres: TestDatabase = {
  dialect: 'postgres',
  traits,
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
  failWithSnapshotConflict: async () => undefined,
  connectionId: async (query) => {
    const [row] = (await query('SELECT pg_backend_pid() AS id')) as { id: number }[];
    return Number(row?.id);
  },
  killConnection: (query, id) => query(`SELECT pg_terminate_backend(${id})`),
  refuseNextIsolationLevel,
  limitLockWait: (query) => query("SET LOCAL lock_timeout = '300ms'"),
  currentDatabaseName: async (query) => {
    const [row] = (await query('SELECT current_database() AS name')) as { name: string }[];
    return row?.name;
  },
  errors: {
    isAbortedTransaction: hasCode('25P02'),
    isLockTimeout: hasCode('55P03'),
    isDeadlock: hasCode('40P01'),
    isSerializationFailure: hasCode('40001'),
    isReadOnlyViolation: hasCode('25006'),
  },
};

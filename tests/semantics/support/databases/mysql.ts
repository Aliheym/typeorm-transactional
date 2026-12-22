import { type Connection, createConnection, type RowDataPacket } from 'mysql2/promise';

import type { DatabaseTrait, TestDatabase } from '../database';
import type { IsolationLevel } from '../subject';
import { hasCode } from './error-codes';

const connection = {
  host: process.env.TEST_MYSQL_HOST ?? 'localhost',
  port: Number(process.env.TEST_MYSQL_PORT ?? 3307),
  user: 'root',
  password: 'mysql',
  allowPublicKeyRetrieval: true,
};

const withAdminConnection = async (run: (admin: Connection) => Promise<unknown>) => {
  const admin = await createConnection(connection);
  try {
    await run(admin);
  } finally {
    await admin.end();
  }
};

const isolationLevels: Record<string, IsolationLevel> = {
  'READ UNCOMMITTED': 'readUncommitted',
  'READ COMMITTED': 'readCommitted',
  'REPEATABLE READ': 'repeatableRead',
  SERIALIZABLE: 'serializable',
};

const raiseTheErrorOfAMariadbSnapshotConflict =
  "SIGNAL SQLSTATE 'HY000' SET MYSQL_ERRNO = 1020, MESSAGE_TEXT = 'Record has changed since last read in table ''ledger'''";

const traits = new Set<DatabaseTrait>([
  'connectionPool',
  'queryStreams',
  'isolationStricterThanDefault',
  'enforcedReadOnly',
  'replication',
  'rollsBackTransactionOnDeadlock',
]);

export const mysql: TestDatabase = {
  dialect: 'mysql',
  traits,
  createDatabase: (name) => withAdminConnection((admin) => admin.query(`CREATE DATABASE ${name}`)),
  dropDatabase: (name) =>
    withAdminConnection((admin) => admin.query(`DROP DATABASE IF EXISTS ${name}`)),
  dataSourceOptions: (name) => ({
    type: 'mysql',
    host: connection.host,
    port: connection.port,
    username: connection.user,
    password: connection.password,
    database: name,
    poolSize: 20,
    extra: { allowPublicKeyRetrieval: true },
  }),
  defaultIsolation: 'repeatableRead',
  connectObserver: async (name) => {
    const observer = await createConnection({ ...connection, database: name });
    return {
      labels: async () => {
        const [rows] = await observer.query<RowDataPacket[]>(
          'SELECT label FROM ledger ORDER BY label',
        );
        return rows.map((row) => row.label as string);
      },
      truncate: async () => {
        await observer.query('TRUNCATE ledger');
      },
      close: () => observer.end(),
    };
  },
  currentIsolation: async (query) => {
    const [row] = (await query(
      'SELECT ISOLATION_LEVEL AS level FROM performance_schema.events_transactions_current WHERE THREAD_ID = PS_CURRENT_THREAD_ID()',
    )) as { level: string }[];
    const level = row && isolationLevels[row.level];
    if (!level) throw new Error(`unknown isolation level ${row?.level}`);
    return level;
  },
  failWithError: (query) => query('SELECT missing_column FROM ledger'),
  failWithSnapshotConflict: (query) => query(raiseTheErrorOfAMariadbSnapshotConflict),
  connectionId: async (query) => {
    const [row] = (await query('SELECT CONNECTION_ID() AS id')) as { id: number | string }[];
    return Number(row?.id);
  },
  killConnection: (query, id) => query(`KILL ${id}`),
  refuseNextIsolationLevel: () => undefined,
  limitLockWait: (query) => query('SET SESSION innodb_lock_wait_timeout = 1'),
  currentDatabaseName: async (query) => {
    const [row] = (await query('SELECT DATABASE() AS name')) as { name: string }[];
    return row?.name;
  },
  errors: {
    isAbortedTransaction: () => false,
    isLockTimeout: hasCode('ER_LOCK_WAIT_TIMEOUT'),
    isDeadlock: hasCode('ER_LOCK_DEADLOCK'),
    isSerializationFailure: hasCode('ER_LOCK_DEADLOCK'),
    isReadOnlyViolation: hasCode('ER_CANT_EXECUTE_IN_READ_ONLY_TRANSACTION'),
  },
};

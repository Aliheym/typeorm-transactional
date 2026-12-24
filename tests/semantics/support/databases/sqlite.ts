import { mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';

import type { DatabaseTrait, TestDatabase } from '../database';
import { hasCode } from './error-codes';

type SqliteDriver = 'sqlite' | 'better-sqlite3';

const directory = join(tmpdir(), 'typeorm-transactional-semantics');

const fileOf = (name: string) => join(directory, `${name}.sqlite`);

const observerBusyTimeoutMs = 5_000;

const removeDatabaseFiles = (name: string) => {
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    rmSync(`${fileOf(name)}${suffix}`, { force: true });
  }
};

const traits = new Set<DatabaseTrait>([]);

export const sqliteDatabase = (driver: SqliteDriver): TestDatabase => ({
  dialect: driver,
  traits,
  createDatabase: async (name) => {
    mkdirSync(directory, { recursive: true });
    removeDatabaseFiles(name);
  },
  dropDatabase: async (name) => removeDatabaseFiles(name),
  dataSourceOptions: (name) => ({ type: driver, database: fileOf(name) }),
  defaultIsolation: 'serializable',
  connectObserver: async (name) => {
    const observer = new Database(fileOf(name), { timeout: observerBusyTimeoutMs });
    return {
      labels: async () => {
        const rows = observer.prepare('SELECT label FROM ledger ORDER BY label').all();
        return rows.map((row) => (row as { label: string }).label);
      },
      truncate: async () => {
        observer.exec('DELETE FROM ledger');
      },
      close: async () => {
        observer.close();
      },
    };
  },
  currentIsolation: async (query) => {
    const [row] = (await query('PRAGMA read_uncommitted')) as { read_uncommitted: number }[];
    return row?.read_uncommitted ? 'readUncommitted' : 'serializable';
  },
  failWithError: (query) => query('SELECT missing_column FROM ledger'),
  failWithSnapshotConflict: async () => undefined,
  connectionId: async () => 0,
  killConnection: async () => undefined,
  refuseNextIsolationLevel: () => undefined,
  limitLockWait: async () => undefined,
  currentDatabaseName: async () => undefined,
  errors: {
    isAbortedTransaction: () => false,
    isLockTimeout: hasCode('SQLITE_BUSY'),
    isDeadlock: () => false,
    isSerializationFailure: hasCode('SQLITE_BUSY'),
    isReadOnlyViolation: hasCode('SQLITE_READONLY'),
  },
});

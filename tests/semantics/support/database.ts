import type { DataSourceOptions } from 'typeorm';

import { mysql } from './databases/mysql';
import { postgres } from './databases/postgres';
import { sqliteDatabase } from './databases/sqlite';
import type { IsolationLevel } from './subject';

export interface Observer {
  labels(): Promise<string[]>;
  truncate(): Promise<void>;
  close(): Promise<void>;
}

type Query = (sql: string) => Promise<unknown>;

const dialects = ['postgres', 'mysql', 'sqlite', 'better-sqlite3'] as const;

export type Dialect = (typeof dialects)[number];

export type DatabaseTrait =
  | 'abortsTransactionOnStatementError'
  | 'connectionPool'
  | 'queryStreams'
  | 'isolationStricterThanDefault'
  | 'enforcedReadOnly'
  | 'replication'
  | 'rollsBackTransactionOnDeadlock';

export interface TestDatabase {
  dialect: Dialect;
  traits: ReadonlySet<DatabaseTrait>;
  createDatabase(name: string): Promise<void>;
  dropDatabase(name: string): Promise<void>;
  dataSourceOptions(name: string): DataSourceOptions;
  connectObserver(name: string): Promise<Observer>;
  defaultIsolation: IsolationLevel;
  currentIsolation(query: Query): Promise<IsolationLevel>;
  currentDatabaseName(query: Query): Promise<string | undefined>;
  failWithError(query: Query): Promise<unknown>;
  failWithSnapshotConflict(query: Query): Promise<unknown>;
  connectionId(query: Query): Promise<number>;
  killConnection(query: Query, id: number): Promise<unknown>;
  refuseNextIsolationLevel(): void;
  limitLockWait(query: Query): Promise<unknown>;
  errors: {
    isAbortedTransaction(error: unknown): boolean;
    isLockTimeout(error: unknown): boolean;
    isDeadlock(error: unknown): boolean;
    isSerializationFailure(error: unknown): boolean;
    isReadOnlyViolation(error: unknown): boolean;
  };
}

const databases: Record<Dialect, TestDatabase> = {
  postgres,
  mysql,
  sqlite: sqliteDatabase('sqlite'),
  'better-sqlite3': sqliteDatabase('better-sqlite3'),
};

const dialect = (process.env.TEST_DATABASE ?? 'postgres') as Dialect;
if (!dialects.includes(dialect)) {
  throw new Error(`TEST_DATABASE must be one of ${dialects.join(', ')}, got "${dialect}"`);
}

export const database: TestDatabase = databases[dialect];

export const databaseHas = (trait: DatabaseTrait) => database.traits.has(trait);

import type { DataSourceOptions } from 'typeorm';

import { postgres } from './databases/postgres';
import type { IsolationLevel } from './subject';

export interface Observer {
  labels(): Promise<string[]>;
  truncate(): Promise<void>;
  close(): Promise<void>;
}

type Query = (sql: string) => Promise<unknown>;

export interface TestDatabase {
  createDatabase(name: string): Promise<void>;
  dropDatabase(name: string): Promise<void>;
  dataSourceOptions(name: string): DataSourceOptions;
  connectObserver(name: string): Promise<Observer>;
  defaultIsolation: IsolationLevel;
  currentIsolation(query: Query): Promise<IsolationLevel>;
  failWithError(query: Query): Promise<unknown>;
  limitLockWait(query: Query): Promise<unknown>;
  errors: {
    isAbortedTransaction(error: unknown): boolean;
    isLockTimeout(error: unknown): boolean;
    isSerializationFailure(error: unknown): boolean;
    isReadOnlyViolation(error: unknown): boolean;
  };
}

export const database: TestDatabase = postgres;

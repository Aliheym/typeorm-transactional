import type { DataSource } from 'typeorm';

export const IsolationLevel = {
  ReadUncommitted: 'readUncommitted',
  ReadCommitted: 'readCommitted',
  RepeatableRead: 'repeatableRead',
  Serializable: 'serializable',
} as const;

export type IsolationLevel = (typeof IsolationLevel)[keyof typeof IsolationLevel];

export const Propagation = {
  Required: 'required',
  RequiresNew: 'requiresNew',
  Nested: 'nested',
  Supports: 'supports',
  Mandatory: 'mandatory',
  Never: 'never',
  NotSupported: 'notSupported',
} as const;

export type Propagation = (typeof Propagation)[keyof typeof Propagation];

export type ErrorClass = abstract new (...args: never[]) => unknown;

export type NoRollbackFor = readonly ErrorClass[] | ((error: unknown) => boolean);

export interface RetryOptions {
  /** How many times the call may run in total, the first run included. */
  attempts: number;
  /** Milliseconds to wait, or a function of the number of the attempt that failed, starting at 1. */
  delay?: number | ((attempt: number) => number);
  /** Replaces the built-in check, which finds deadlocks and serialization failures on Postgres, CockroachDB, MySQL and MariaDB. */
  on?: (error: unknown) => boolean;
}

export interface TransactionDefaults {
  isolationLevel?: IsolationLevel;
  onHookError?: (error: unknown) => void;
  /** Rejects a call that committed when an awaited hook fails after the commit. */
  rejectOnHookError?: boolean;
  noRollbackFor?: NoRollbackFor;
  readOnly?: boolean;
  replica?: boolean;
  retry?: number | RetryOptions;
}

export interface EnableTransactionalOptions extends TransactionDefaults {
  name?: string;
  implicit?: boolean;
}

export type DataSourceReference = string | DataSource;

export interface TransactionOptions extends TransactionDefaults {
  propagation?: Propagation;
  dataSource?: DataSourceReference;
}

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

export interface TransactionDefaults {
  isolationLevel?: IsolationLevel;
  onHookError?: (error: unknown) => void;
  noRollbackFor?: NoRollbackFor;
  readOnly?: boolean;
  replica?: boolean;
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

import type { DataSource } from 'typeorm';

export const IsolationLevel = {
  ReadUncommitted: 'readUncommitted',
  ReadCommitted: 'readCommitted',
  RepeatableRead: 'repeatableRead',
  Serializable: 'serializable',
} as const;

export type IsolationLevel = (typeof IsolationLevel)[keyof typeof IsolationLevel];

export interface TransactionDefaults {
  isolationLevel?: IsolationLevel;
  readOnly?: boolean;
  replica?: boolean;
}

export interface EnableTransactionalOptions extends TransactionDefaults {
  name?: string;
  implicit?: boolean;
}

export type DataSourceReference = string | DataSource;

export interface TransactionOptions extends TransactionDefaults {
  dataSource?: DataSourceReference;
}

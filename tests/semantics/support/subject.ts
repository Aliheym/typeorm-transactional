import type { DataSource } from 'typeorm';

const versions = ['0.6', '1.0'] as const;

export type Version = (typeof versions)[number];

export type Propagation =
  'required' | 'requiresNew' | 'nested' | 'supports' | 'mandatory' | 'never' | 'notSupported';

export type IsolationLevel =
  'readUncommitted' | 'readCommitted' | 'repeatableRead' | 'serializable';

export interface TransactionOptions {
  propagation?: Propagation;
  isolationLevel?: IsolationLevel;
  dataSource?: string;
  readOnly?: boolean;
  noRollbackFor?: (abstract new (...args: never[]) => Error)[] | ((error: unknown) => boolean);
  onHookError?: (error: unknown) => void;
}

export interface SetupOptions {
  implicit?: boolean;
  isolationLevel?: IsolationLevel;
}

export interface CurrentTransaction {
  isNew: boolean;
  setRollbackOnly(): void;
  manager: { query(sql: string, parameters?: unknown[]): Promise<unknown> };
}

export interface Subject {
  version: Version;
  pendingCases?: ReadonlySet<string>;
  skippedCases?: ReadonlySet<string>;
  TransactionalError: abstract new (...args: never[]) => Error;
  enableTransactional(dataSource: DataSource, name: string, options?: SetupOptions): void;
  disableTransactional(dataSource: DataSource): void;
  runInTransaction<T>(fn: () => T | Promise<T>, options?: TransactionOptions): Promise<T>;
  Transactional(options?: TransactionOptions): MethodDecorator;
  beforeCommit(hook: () => unknown): void;
  afterCommit(hook: () => unknown, options?: { background?: boolean }): void;
  afterRollback(hook: (error: unknown) => unknown): void;
  afterCompletion(hook: (error: unknown) => unknown): void;
  currentTransaction(dataSource?: string): CurrentTransaction | undefined;
}

const version = (process.env.TEST_SUBJECT ?? '0.6') as Version;
if (!versions.includes(version)) {
  throw new Error(`TEST_SUBJECT must be one of ${versions.join(', ')}, got "${version}"`);
}

export const subject: Subject = (await import(`./subjects/${version}.ts`)).subject;

export const byVersion = <T>(values: Record<Version, T>): T => values[subject.version];

export const forVersion = async (actions: Record<Version, () => unknown>) => {
  await actions[subject.version]();
};

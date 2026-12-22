import type { DataSource } from 'typeorm';

const subjects = ['0.6', '1.0', 'compat'] as const;

export type SubjectName = (typeof subjects)[number];

export type Version = Exclude<SubjectName, 'compat'>;

export type Propagation =
  'required' | 'requiresNew' | 'nested' | 'supports' | 'mandatory' | 'never' | 'notSupported';

export type IsolationLevel =
  'readUncommitted' | 'readCommitted' | 'repeatableRead' | 'serializable';

interface RetryOptions {
  attempts: number;
  delay?: number | ((attempt: number) => number);
  on?: (error: unknown) => boolean;
}

export interface TransactionOptions {
  propagation?: Propagation;
  isolationLevel?: IsolationLevel;
  dataSource?: string;
  readOnly?: boolean;
  noRollbackFor?: (abstract new (...args: never[]) => Error)[] | ((error: unknown) => boolean);
  onHookError?: (error: unknown) => void;
  rejectOnHookError?: boolean;
  retry?: number | RetryOptions;
}

export interface SetupOptions {
  implicit?: boolean;
  isolationLevel?: IsolationLevel;
  retry?: number | RetryOptions;
}

export interface CurrentTransaction {
  isNew: boolean;
  setRollbackOnly(): void;
  manager: { query(sql: string, parameters?: unknown[]): Promise<unknown> };
}

export interface Subject {
  name: SubjectName;
  pendingCases?: ReadonlySet<string>;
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

const name = (process.env.TEST_SUBJECT ?? '0.6') as SubjectName;
if (!subjects.includes(name)) {
  throw new Error(`TEST_SUBJECT must be one of ${subjects.join(', ')}, got "${name}"`);
}

export const subject: Subject = (await import(`./subjects/${name}.ts`)).subject;

let expectedVersion: Version = name === '1.0' ? '1.0' : '0.6';

export const expectVersion = (version: Version) => {
  expectedVersion = version;
};

export const byVersion = <T>(values: Record<Version, T>): T => values[expectedVersion];

export const forVersion = async (actions: Record<Version, () => unknown>) => {
  await byVersion(actions)();
};

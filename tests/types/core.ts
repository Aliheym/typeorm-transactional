import type { DataSource, EntityManager } from 'typeorm';
import {
  afterCommit,
  afterCompletion,
  afterRollback,
  beforeCommit,
  currentTransaction,
  diagnosticsChannels,
  disableTransactional,
  enableTransactional,
  IsolationLevel,
  isTransactionalError,
  Propagation,
  runInTransaction,
  type TransactionOptions,
  UnknownDataSourceError,
  wrapInTransaction,
} from 'typeorm-transactional';

export const setUp = (dataSource: DataSource) => {
  enableTransactional(dataSource, {
    name: 'analytics',
    isolationLevel: 'repeatableRead',
    noRollbackFor: [RangeError],
    retry: { attempts: 3, delay: (attempt) => attempt * 100 },
  });
  disableTransactional(dataSource);
};

const options: TransactionOptions = {
  propagation: Propagation.RequiresNew,
  isolationLevel: IsolationLevel.Serializable,
  noRollbackFor: (error) => error instanceof RangeError,
};

export const asyncResult: Promise<number> = runInTransaction(async () => 1, options);
export const syncResult: Promise<string> = runInTransaction(() => 'saved', { readOnly: true });

// @ts-expect-error: not a propagation
runInTransaction(async () => 1, { propagation: 'sometimes' });

const rename = async (id: number, name: string) => ({ id, name });
export const renameInTransaction: typeof rename = wrapInTransaction(rename, { retry: 2 });

// @ts-expect-error: wrapInTransaction() takes only promise-returning functions
wrapInTransaction(() => 'not a promise');

export const registerHooks = () => {
  beforeCommit(async () => {});
  afterCommit(() => {}, { withoutTransaction: 'run' });
  afterRollback((error) => String(error), { background: true });
  afterCompletion((completion) => completion.status === 'committed');
};

export const activeManager = (): EntityManager | undefined => currentTransaction()?.manager;

export const requestedDataSource = (error: unknown) => {
  if (error instanceof UnknownDataSourceError) return error.requested;

  if (isTransactionalError(error, 'TRANSACTIONAL_UNKNOWN_DATA_SOURCE')) return error.registered[0];

  return undefined;
};

export const beginChannel: 'typeorm-transactional:begin' = diagnosticsChannels.begin;

import {
  addTransactionalDataSource,
  IsolationLevel,
  initializeTransactionalContext,
  Propagation,
  runInTransaction,
  runOnTransactionCommit,
  runOnTransactionComplete,
  runOnTransactionRollback,
  type StorageDriver,
  Transactional,
  TransactionalError,
  type WrapInTransactionOptions,
} from 'typeorm-transactional-0.6';

import type { Subject, TransactionOptions } from '../subject';

initializeTransactionalContext({
  storageDriver: (process.env.TEST_STORAGE_DRIVER ?? 'ASYNC_LOCAL_STORAGE') as StorageDriver,
});

const propagations = {
  required: Propagation.REQUIRED,
  requiresNew: Propagation.REQUIRES_NEW,
  nested: Propagation.NESTED,
  supports: Propagation.SUPPORTS,
  mandatory: Propagation.MANDATORY,
  never: Propagation.NEVER,
  notSupported: Propagation.NOT_SUPPORTED,
};

const isolationLevels = {
  readUncommitted: IsolationLevel.READ_UNCOMMITTED,
  readCommitted: IsolationLevel.READ_COMMITTED,
  repeatableRead: IsolationLevel.REPEATABLE_READ,
  serializable: IsolationLevel.SERIALIZABLE,
};

const notIn06 = (feature: string): never => {
  throw new Error(`${feature} does not exist in 0.6`);
};

const toWrapOptions = (options: TransactionOptions = {}): WrapInTransactionOptions => {
  if (options.readOnly !== undefined) notIn06('readOnly');
  if (options.noRollbackFor !== undefined) notIn06('noRollbackFor');
  if (options.onHookError !== undefined) notIn06('onHookError');

  return {
    propagation: options.propagation && propagations[options.propagation],
    isolationLevel: options.isolationLevel && isolationLevels[options.isolationLevel],
    connectionName: options.dataSource,
  };
};

export const subject: Subject = {
  version: '0.6',
  TransactionalError,
  enableTransactional: (dataSource, name, options) => {
    if (options?.implicit !== undefined) notIn06('implicit');
    addTransactionalDataSource({ name, dataSource });
  },
  disableTransactional: () => notIn06('disableTransactional'),
  runInTransaction: (fn, options) => Promise.resolve(runInTransaction(fn, toWrapOptions(options))),
  Transactional: (options) => Transactional(toWrapOptions(options)),
  beforeCommit: () => notIn06('beforeCommit'),
  afterCommit: (hook, options) => {
    if (options?.background !== undefined) notIn06('background hooks');
    runOnTransactionCommit(hook);
  },
  afterRollback: runOnTransactionRollback,
  afterCompletion: runOnTransactionComplete,
  currentTransaction: () => notIn06('currentTransaction'),
};

import type { WrapInTransactionOptions } from 'typeorm-transactional-0.6';
import * as releasedApi from 'typeorm-transactional-0.6';

import type { Subject, TransactionOptions } from '../subject';

const missingIn0x = (feature: string): never => {
  throw new Error(`${feature} does not exist in the 0.x API`);
};

releasedApi.initializeTransactionalContext({
  storageDriver: (process.env.TEST_STORAGE_DRIVER ??
    'ASYNC_LOCAL_STORAGE') as releasedApi.StorageDriver,
});

const { IsolationLevel, Propagation } = releasedApi;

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

const toWrapOptions = (options: TransactionOptions = {}): WrapInTransactionOptions => {
  if (options.readOnly !== undefined) missingIn0x('readOnly');
  if (options.noRollbackFor !== undefined) missingIn0x('noRollbackFor');
  if (options.onHookError !== undefined) missingIn0x('onHookError');
  if (options.rejectOnHookError !== undefined) missingIn0x('rejectOnHookError');
  if (options.retry !== undefined) missingIn0x('retry');

  return {
    propagation: options.propagation && propagations[options.propagation],
    isolationLevel: options.isolationLevel && isolationLevels[options.isolationLevel],
    connectionName: options.dataSource,
  };
};

export const subject: Subject = {
  name: '0.6',
  TransactionalError: releasedApi.TransactionalError,
  enableTransactional: (dataSource, dataSourceName, options) => {
    if (options?.implicit !== undefined) missingIn0x('implicit');
    if (options?.retry !== undefined) missingIn0x('retry');
    releasedApi.addTransactionalDataSource({ name: dataSourceName, dataSource });
  },
  disableTransactional: () => missingIn0x('disableTransactional'),
  runInTransaction: (fn, options) =>
    Promise.resolve(releasedApi.runInTransaction(fn, toWrapOptions(options))),
  Transactional: (options) => releasedApi.Transactional(toWrapOptions(options)),
  beforeCommit: () => missingIn0x('beforeCommit'),
  afterCommit: (hook, options) => {
    if (options?.background !== undefined) missingIn0x('background hooks');
    releasedApi.runOnTransactionCommit(hook);
  },
  afterRollback: releasedApi.runOnTransactionRollback,
  afterCompletion: releasedApi.runOnTransactionComplete,
  currentTransaction: () => missingIn0x('currentTransaction'),
};

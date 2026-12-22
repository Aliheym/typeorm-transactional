import type * as releasedApi from 'typeorm-transactional-0.6';
import type { WrapInTransactionOptions } from 'typeorm-transactional-0.6';

import type { Subject, SubjectName, TransactionOptions } from '../subject';

export type ReleasedApi = typeof releasedApi;

const missingIn0x = (feature: string): never => {
  throw new Error(`${feature} does not exist in the 0.x API`);
};

export const subjectOver0xApi = (name: SubjectName, api: ReleasedApi): Subject => {
  const { IsolationLevel, Propagation } = api;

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

  return {
    name,
    TransactionalError: api.TransactionalError,
    enableTransactional: (dataSource, dataSourceName, options) => {
      if (options?.implicit !== undefined) missingIn0x('implicit');
      if (options?.retry !== undefined) missingIn0x('retry');
      api.addTransactionalDataSource({ name: dataSourceName, dataSource });
    },
    disableTransactional: () => missingIn0x('disableTransactional'),
    runInTransaction: (fn, options) =>
      Promise.resolve(api.runInTransaction(fn, toWrapOptions(options))),
    Transactional: (options) => api.Transactional(toWrapOptions(options)),
    beforeCommit: () => missingIn0x('beforeCommit'),
    afterCommit: (hook, options) => {
      if (options?.background !== undefined) missingIn0x('background hooks');
      api.runOnTransactionCommit(hook);
    },
    afterRollback: api.runOnTransactionRollback,
    afterCompletion: api.runOnTransactionComplete,
    currentTransaction: () => missingIn0x('currentTransaction'),
  };
};

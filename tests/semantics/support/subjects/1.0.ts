import {
  afterCommit,
  afterCompletion,
  afterRollback,
  beforeCommit,
  currentTransaction,
  disableTransactional,
  enableTransactional,
  runInTransaction,
  Transactional,
  TransactionalError,
} from '../../../../src';
import type { Subject } from '../subject';

export const subject: Subject = {
  version: '1.0',
  skippedCases: new Set(['A50:mysql']),
  pendingCases: new Set(['O31:mysql', 'O32:mysql']),
  TransactionalError,
  enableTransactional: (dataSource, name, options) => {
    enableTransactional(dataSource, { name, ...options });
  },
  disableTransactional,
  runInTransaction,
  Transactional: (options) => Transactional(options) as MethodDecorator,
  beforeCommit,
  currentTransaction,
  afterCommit,
  afterRollback,
  afterCompletion: (hook) => {
    afterCompletion((completion) => hook('error' in completion ? completion.error : undefined));
  },
};

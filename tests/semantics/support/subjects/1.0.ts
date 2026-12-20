import {
  afterCommit,
  afterCompletion,
  afterRollback,
  beforeCommit,
  disableTransactional,
  enableTransactional,
  runInTransaction,
  Transactional,
  TransactionalError,
} from '../../../../src';
import type { Subject } from '../subject';

export const subject: Subject = {
  version: '1.0',
  TransactionalError,
  enableTransactional: (dataSource, name, options) => {
    enableTransactional(dataSource, { name, ...options });
  },
  disableTransactional,
  runInTransaction,
  Transactional: (options) => Transactional(options) as MethodDecorator,
  beforeCommit,
  afterCommit,
  afterRollback,
  afterCompletion: (hook) => {
    afterCompletion((completion) => hook('error' in completion ? completion.error : undefined));
  },
};

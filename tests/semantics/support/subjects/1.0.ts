import {
  afterCommit,
  afterCompletion,
  afterRollback,
  beforeCommit,
  disableTransactional,
  enableTransactional,
  runInTransaction,
  TransactionalError,
} from '../../../../src';
import type { Subject } from '../subject';

const notBuiltYet = (feature: string) => new Error(`${feature} is not built in 1.0 yet`);

export const subject: Subject = {
  version: '1.0',
  pendingCases: new Set(['D01', 'D02', 'D03', 'D04']),
  TransactionalError,
  enableTransactional: (dataSource, name, options) => {
    enableTransactional(dataSource, { name, ...options });
  },
  disableTransactional,
  runInTransaction,
  Transactional: () => (_target, _key, descriptor) => {
    descriptor.value = (() => Promise.reject(notBuiltYet('@Transactional()'))) as never;
  },
  beforeCommit,
  afterCommit,
  afterRollback,
  afterCompletion: (hook) => {
    afterCompletion((completion) => hook('error' in completion ? completion.error : undefined));
  },
};

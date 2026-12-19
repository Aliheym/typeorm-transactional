import {
  disableTransactional,
  enableTransactional,
  runInTransaction,
  TransactionalError,
} from '../../../../src';
import type { Subject } from '../subject';

const notBuiltYet = (feature: string) => new Error(`${feature} is not built in 1.0 yet`);

export const subject: Subject = {
  version: '1.0',
  pendingCases: new Set([
    'C07',
    'D01',
    'D02',
    'D03',
    'D04',
    'H01',
    'H02',
    'H03',
    'H04',
    'H05',
    'H06',
    'H07',
    'H09',
    'H10',
    'H11',
    'H12',
    'H13',
    'H14',
    'H15',
    'H16',
    'H17',
    'H18',
    'H19',
    'H20',
    'H21',
    'O13',
  ]),
  TransactionalError,
  enableTransactional: (dataSource, name, options) => {
    enableTransactional(dataSource, { name, ...options });
  },
  disableTransactional,
  runInTransaction,
  Transactional: () => (_target, _key, descriptor) => {
    descriptor.value = (() => Promise.reject(notBuiltYet('@Transactional()'))) as never;
  },
  beforeCommit: () => {
    throw notBuiltYet('beforeCommit');
  },
  afterCommit: () => {
    throw notBuiltYet('afterCommit');
  },
  afterRollback: () => {
    throw notBuiltYet('afterRollback');
  },
  afterCompletion: () => {
    throw notBuiltYet('afterCompletion');
  },
};

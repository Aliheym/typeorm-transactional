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
    'C04',
    'C05',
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
    'I03',
    'I04',
    'I05',
    'O01',
    'O02',
    'O06',
    'O09',
    'O10',
    'O11',
    'O12',
    'O13',
    'O14',
    'P03',
    'P04',
    'P05',
    'P06',
    'P07',
    'P08',
    'P14',
    'P15',
    'P16',
    'P17',
    'P18',
    'P19',
    'P20',
    'P21',
    'P22',
  ]),
  TransactionalError,
  enableTransactional: (dataSource, name, options) => {
    enableTransactional(dataSource, { name, ...options });
  },
  disableTransactional,
  runInTransaction: (fn, { propagation, noRollbackFor, ...options } = {}) => {
    if (propagation !== undefined && propagation !== 'required') {
      return Promise.reject(notBuiltYet(`propagation '${propagation}'`));
    }
    if (noRollbackFor !== undefined) return Promise.reject(notBuiltYet('noRollbackFor'));
    return runInTransaction(fn, options);
  },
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

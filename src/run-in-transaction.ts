import type { DataSource } from 'typeorm';

import { currentScope, runInScope } from './context';
import type { TransactionOptions } from './options';
import { assertAnyDataSourceEnabled, resolveDataSource } from './registry';
import { findTransaction, type Scope } from './scope';
import { Transaction } from './transaction';

type Work<T> = () => T | PromiseLike<T>;

const ignore = () => {};

const runInOwnTransaction = async <T>(
  outer: Scope | undefined,
  dataSource: DataSource | undefined,
  fn: Work<T>,
  options: TransactionOptions,
) => {
  const transaction = new Transaction(options, dataSource);
  const scope: Scope = { outer, dataSource, transaction };

  let result: T;
  try {
    result = await runInScope(scope, fn);
  } catch (error) {
    await transaction.finish('rollback').catch(ignore);
    throw error;
  }

  await transaction.finish('commit');

  return result;
};

const resolveOptionalDataSource = (options: TransactionOptions) => {
  if (options.dataSource === undefined) return undefined;

  return resolveDataSource(options.dataSource);
};

export const runInTransaction = async <T>(
  fn: Work<T>,
  options: TransactionOptions = {},
): Promise<T> => {
  assertAnyDataSourceEnabled();

  const outer = currentScope();
  const dataSource = resolveOptionalDataSource(options);

  if (!dataSource) return runInOwnTransaction(outer, dataSource, fn, options);

  const { transaction: joined } = findTransaction(outer, dataSource, false);
  if (joined) {
    joined.assertNotFinished();
    return runInScope({ outer, dataSource, transaction: joined }, fn);
  }

  return runInOwnTransaction(outer, dataSource, fn, options);
};

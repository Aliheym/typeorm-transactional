import type { DataSource } from 'typeorm';

import { currentScope } from './context';
import { CrossDatabaseError } from './errors';
import { describeDataSource, enlistsImplicitly } from './registry';
import { findTransaction } from './scope';
import type { CreateQueryRunner } from './transaction';

const restoreCreateQueryRunner = (
  dataSource: DataSource,
  ownProperty: PropertyDescriptor | undefined,
) => {
  if (ownProperty) {
    Object.defineProperty(dataSource, 'createQueryRunner', ownProperty);
    return;
  }

  Reflect.deleteProperty(dataSource, 'createQueryRunner');
};

export const installSeam = (dataSource: DataSource) => {
  const ownProperty = Object.getOwnPropertyDescriptor(dataSource, 'createQueryRunner');
  const createQueryRunner: CreateQueryRunner = dataSource.createQueryRunner.bind(dataSource);

  dataSource.createQueryRunner = (mode) => {
    const implicit = enlistsImplicitly(dataSource);
    const { transaction, claimedElsewhere } = findTransaction(currentScope(), dataSource, implicit);
    if (transaction) return transaction.queryRunnerFor(dataSource, createQueryRunner);

    if (claimedElsewhere && implicit) {
      throw new CrossDatabaseError(
        describeDataSource(claimedElsewhere),
        describeDataSource(dataSource),
      );
    }

    return createQueryRunner(mode);
  };

  return () => restoreCreateQueryRunner(dataSource, ownProperty);
};

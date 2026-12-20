import type { DataSource, EntityManager, QueryRunner } from 'typeorm';
import { assertTheOneConnectionIsFree } from './connection';
import { currentScope } from './context';
import { fromTypeormIsolationLevel, type TypeormIsolationLevel } from './dialect';
import { CrossDatabaseError } from './errors';
import { describeDataSource, enlistsImplicitly } from './registry';
import { runInTransaction } from './run-in-transaction';
import { findTransaction } from './scope';
import type { CreateQueryRunner } from './transaction';

type ManagerWork = (manager: EntityManager) => unknown;
type ManagerTransaction = (
  isolationOrWork: TypeormIsolationLevel | ManagerWork,
  work?: ManagerWork,
) => Promise<unknown>;

const replaceOwnProperty = <T extends object>(target: T, key: keyof T & string, value: unknown) => {
  const ownProperty = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { value, configurable: true, writable: true });

  return () => {
    if (ownProperty) {
      Object.defineProperty(target, key, ownProperty);
      return;
    }

    Reflect.deleteProperty(target, key);
  };
};

const lookUpTransaction = (dataSource: DataSource) =>
  findTransaction(currentScope(), dataSource, enlistsImplicitly(dataSource));

const exemptsNothing = () => false;

const runAsNestedCall = (
  dataSource: DataSource,
  work: ManagerWork,
  isolation: TypeormIsolationLevel,
) => {
  const managerInsideCall = () => dataSource.createQueryRunner().manager;

  return runInTransaction(() => work(managerInsideCall()), {
    propagation: 'nested',
    isolationLevel: fromTypeormIsolationLevel(isolation),
    dataSource,
    noRollbackFor: exemptsNothing,
  });
};

const prototypeTransactionOf = (manager: EntityManager) =>
  Reflect.get(Object.getPrototypeOf(manager), 'transaction') as ManagerTransaction;

const transactionNestedInsideScopes = (dataSource: DataSource) =>
  function transaction(
    this: EntityManager,
    isolationOrWork: TypeormIsolationLevel | ManagerWork,
    maybeWork?: ManagerWork,
  ) {
    const isWorkFirst = typeof isolationOrWork === 'function';
    const work = isWorkFirst ? isolationOrWork : maybeWork;
    const isolation = isWorkFirst ? undefined : isolationOrWork;

    const { transaction } = lookUpTransaction(dataSource);
    const boundRunner = this.queryRunner;
    const isBoundElsewhere = boundRunner !== undefined && !transaction?.owns(boundRunner);
    const nestsInsideScope = transaction !== undefined && !isBoundElsewhere && work !== undefined;
    if (nestsInsideScope) return runAsNestedCall(dataSource, work, isolation);

    return prototypeTransactionOf(this).call(this, isolationOrWork, maybeWork);
  };

const routeQueryRunners = (dataSource: DataSource) => {
  const createQueryRunner: CreateQueryRunner = dataSource.createQueryRunner.bind(dataSource);

  const routed = (mode?: Parameters<CreateQueryRunner>[0]): QueryRunner => {
    const { transaction, claimedElsewhere } = lookUpTransaction(dataSource);
    if (transaction) return transaction.queryRunnerFor(dataSource, createQueryRunner);

    const crossesIntoClaimedTransaction =
      claimedElsewhere !== undefined && enlistsImplicitly(dataSource);
    if (crossesIntoClaimedTransaction) {
      throw new CrossDatabaseError(
        describeDataSource(claimedElsewhere),
        describeDataSource(dataSource),
      );
    }

    assertTheOneConnectionIsFree(dataSource);

    return createQueryRunner(mode);
  };

  return replaceOwnProperty(dataSource, 'createQueryRunner', routed);
};

const nestNewManagerTransactions = (dataSource: DataSource, transaction: ManagerTransaction) => {
  const createEntityManager = dataSource.createEntityManager.bind(dataSource);

  const withNestedTransactions = (queryRunner?: QueryRunner) => {
    const manager = createEntityManager(queryRunner);
    Object.defineProperty(manager, 'transaction', {
      value: transaction,
      configurable: true,
      writable: true,
    });

    return manager;
  };

  return replaceOwnProperty(dataSource, 'createEntityManager', withNestedTransactions);
};

export const installSeam = (dataSource: DataSource) => {
  const transaction = transactionNestedInsideScopes(dataSource) as ManagerTransaction;
  const restorers = [
    routeQueryRunners(dataSource),
    nestNewManagerTransactions(dataSource, transaction),
    replaceOwnProperty(dataSource.manager, 'transaction', transaction),
  ];

  return () => {
    for (const restore of restorers.reverse()) restore();
  };
};

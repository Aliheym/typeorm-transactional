import type { DataSource, EntityManager, QueryRunner } from 'typeorm';
import { assertCanQueryOutsideTransactions } from './connection';
import { currentScope } from './context';
import { fromTypeormIsolationLevel, type TypeormIsolationLevel } from './dialect';
import { CrossDatabaseError } from './errors';
import { exposeRunner } from './exposed-runner';
import { replaceOwnProperty, restoreAll } from './own-property';
import { describeDataSource, enlistsImplicitly } from './registry';
import { runInTransaction } from './run-in-transaction';
import { findTransaction, liveUnitOn, savepointLayersFor, type TransactionLookup } from './scope';
import type { CreateQueryRunner, Transaction } from './transaction';

type ManagerWork = (manager: EntityManager) => unknown;
type ManagerTransaction = (
  isolationOrWork: TypeormIsolationLevel | ManagerWork,
  work?: ManagerWork,
) => Promise<unknown>;

const lookUpTransaction = (dataSource: DataSource): TransactionLookup => {
  const scope = currentScope();
  const acceptUnclaimed = enlistsImplicitly(dataSource);
  const lookup = findTransaction(scope, dataSource, acceptUnclaimed);

  const { transaction } = lookup;
  const lateQuery = transaction?.tolerances.lateQuery;
  if (!lateQuery) return lookup;

  const [innermostLayer] = savepointLayersFor(scope, transaction, dataSource);
  const isLate = (innermostLayer ?? transaction).isFinished;
  if (!isLate) return lookup;

  lateQuery();
  return {};
};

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

const runnerBoundTo = (manager: EntityManager): QueryRunner | undefined =>
  Object.getOwnPropertyDescriptor(manager, 'queryRunner')?.value;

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
    const boundRunner = runnerBoundTo(this);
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

    assertCanQueryOutsideTransactions(dataSource);

    return createQueryRunner(mode);
  };

  return replaceOwnProperty(dataSource, 'createQueryRunner', routed);
};

const currentRunnerOn = (dataSource: DataSource) => {
  const runners = new WeakMap<Transaction, QueryRunner>();

  return () => {
    const unit = liveUnitOn(currentScope(), dataSource, enlistsImplicitly(dataSource));
    if (!unit) return undefined;

    const known = runners.get(unit.transaction);
    if (known) return known;

    const runner = dataSource.createQueryRunner();
    runners.set(unit.transaction, runner);

    return runner;
  };
};

const connectManager = (
  manager: EntityManager,
  transaction: ManagerTransaction,
  currentRunner: () => QueryRunner | undefined,
) =>
  restoreAll([
    exposeRunner(manager, currentRunner),
    replaceOwnProperty(manager, 'transaction', transaction),
  ]);

const connectNewManagers = (dataSource: DataSource, connect: (manager: EntityManager) => void) => {
  const createEntityManager = dataSource.createEntityManager.bind(dataSource);

  const createConnected = (queryRunner?: QueryRunner) => {
    const manager = createEntityManager(queryRunner);
    connect(manager);

    return manager;
  };

  return replaceOwnProperty(dataSource, 'createEntityManager', createConnected);
};

export const installSeam = (dataSource: DataSource) => {
  const transaction = transactionNestedInsideScopes(dataSource) as ManagerTransaction;
  const currentRunner = currentRunnerOn(dataSource);
  const connect = (manager: EntityManager) => connectManager(manager, transaction, currentRunner);

  return restoreAll([
    routeQueryRunners(dataSource),
    connectNewManagers(dataSource, connect),
    connect(dataSource.manager),
  ]);
};

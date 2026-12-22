import type { DataSource, EntityManager, QueryRunner } from 'typeorm';
import { assertCanQueryOutsideTransactions } from './connection';
import { currentScope } from './context';
import { fromTypeormIsolationLevel, type TypeormIsolationLevel } from './dialect';
import { CrossDatabaseError } from './errors';
import { exposeRunner, runnerBoundTo } from './exposed-runner';
import { replaceOwnProperty, restoreAll } from './own-property';
import { describeDataSource, enlistsImplicitly } from './registry';
import { runInTransaction } from './run-in-transaction';
import {
  findTransaction,
  liveUnitOn,
  runJoinChecks,
  type Scope,
  savepointLayersFor,
  type TransactionLookup,
} from './scope';
import type { CreateQueryRunner } from './transaction';

type ManagerWork = (manager: EntityManager) => unknown;
type ManagerTransaction = (
  isolationOrWork: TypeormIsolationLevel | ManagerWork,
  work?: ManagerWork,
) => Promise<unknown>;

const lookUpTransaction = (dataSource: DataSource, scope: Scope | undefined): TransactionLookup => {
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

const transactionNestedInsideScopes = (dataSource: DataSource) =>
  function transaction(
    this: EntityManager,
    isolationOrWork: TypeormIsolationLevel | ManagerWork,
    maybeWork?: ManagerWork,
  ) {
    const isWorkFirst = typeof isolationOrWork === 'function';
    const work = isWorkFirst ? isolationOrWork : maybeWork;
    const isolation = isWorkFirst ? undefined : isolationOrWork;

    const { transaction } = lookUpTransaction(dataSource, currentScope());
    const boundRunner = runnerBoundTo(this);
    const isBoundElsewhere = boundRunner !== undefined && !transaction?.owns(boundRunner);
    const nestsInsideScope = transaction !== undefined && !isBoundElsewhere && work !== undefined;
    if (nestsInsideScope) return runAsNestedCall(dataSource, work, isolation);

    return prototypeTransactionOf(this).call(this, isolationOrWork, maybeWork);
  };

const routeQueryRunners = (dataSource: DataSource, createQueryRunner: CreateQueryRunner) => {
  const routed = (mode?: Parameters<CreateQueryRunner>[0]): QueryRunner => {
    const scope = currentScope();
    const { transaction, claimedElsewhere } = lookUpTransaction(dataSource, scope);
    if (transaction) {
      runJoinChecks(scope, transaction, dataSource);

      return transaction.queryRunnerFor(dataSource, createQueryRunner);
    }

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

const currentRunnerOn = (dataSource: DataSource, createQueryRunner: CreateQueryRunner) => () => {
  const scope = currentScope();
  const unit = liveUnitOn(scope, dataSource, enlistsImplicitly(dataSource));
  if (!unit) return undefined;

  const { transaction } = unit;
  runJoinChecks(scope, transaction, dataSource);

  return transaction.exposedQueryRunnerFor(dataSource, createQueryRunner);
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
  const createQueryRunner: CreateQueryRunner = dataSource.createQueryRunner.bind(dataSource);
  const transaction = transactionNestedInsideScopes(dataSource) as ManagerTransaction;
  const currentRunner = currentRunnerOn(dataSource, createQueryRunner);
  const connect = (manager: EntityManager) => connectManager(manager, transaction, currentRunner);

  return restoreAll([
    routeQueryRunners(dataSource, createQueryRunner),
    connectNewManagers(dataSource, connect),
    connect(dataSource.manager),
  ]);
};

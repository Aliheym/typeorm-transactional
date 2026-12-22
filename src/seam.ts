import type { DataSource, EntityManager, QueryRunner } from 'typeorm';
import { assertCanQueryOutsideTransactions } from './connection';
import { currentScope } from './context';
import { dialectOf, fromTypeormIsolationLevel, type TypeormIsolationLevel } from './dialect';
import { CrossDatabaseError } from './errors';
import { describeDataSource, enlistsImplicitly } from './registry';
import { runInTransaction } from './run-in-transaction';
import {
  findTransaction,
  runJoinChecks,
  type Scope,
  savepointLayersFor,
  type TransactionLookup,
} from './scope';
import type { CreateQueryRunner } from './transaction';
import { runPlainTransactionInTurn } from './turns';

type ManagerWork = (manager: EntityManager) => unknown;
type ManagerTransaction = (
  isolationOrWork: TypeormIsolationLevel | ManagerWork,
  work?: ManagerWork,
) => Promise<unknown>;

export const replaceOwnProperty = <T extends object>(
  target: T,
  key: keyof T & string,
  value: unknown,
) => {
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
    const boundRunner = this.queryRunner;
    const isBoundElsewhere = boundRunner !== undefined && !transaction?.owns(boundRunner);
    const nestsInsideScope = transaction !== undefined && !isBoundElsewhere && work !== undefined;
    if (nestsInsideScope) return runAsNestedCall(dataSource, work, isolation);

    const runPlainTransaction = () =>
      prototypeTransactionOf(this).call(this, isolationOrWork, maybeWork);
    if (!dialectOf(dataSource).sharesOneQueryRunner) return runPlainTransaction();

    assertCanQueryOutsideTransactions(dataSource);

    return runPlainTransactionInTurn(dataSource, runPlainTransaction);
  };

const routeQueryRunners = (dataSource: DataSource) => {
  const createQueryRunner: CreateQueryRunner = dataSource.createQueryRunner.bind(dataSource);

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

const nestNewManagerTransactions = (dataSource: DataSource, transaction: ManagerTransaction) => {
  const createEntityManager = dataSource.createEntityManager.bind(dataSource);

  const withNestedTransactions = (queryRunner?: QueryRunner) => {
    const manager = createEntityManager(queryRunner);
    replaceOwnProperty(manager, 'transaction', transaction);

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

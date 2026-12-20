import type { DataSource, QueryRunner } from 'typeorm';

import { currentScope } from './context';
import {
  type Dialect,
  dialectOf,
  fromTypeormIsolationLevel,
  type TypeormIsolationLevel,
  toTypeormIsolationLevel,
  waitForTurnToTransact,
} from './dialect';
import {
  ParallelSavepointError,
  SingleConnectionError,
  TransactionBeginError,
  UnfinishedSavepointError,
} from './errors';
import { assertJoinableIsolation } from './isolation';
import type { TransactionDefaults } from './options';
import { QueryRunnerView } from './query-runner-view';
import { describeDataSource } from './registry';
import type { SavepointLayer } from './savepoint-layer';
import { type Savepoint, SavepointStack, transactionDepthOf } from './savepoint-stack';
import { enclosingTransactionHolds, isInsideLayer, savepointLayersFor } from './scope';
import type { Outcome, Transaction } from './transaction';

type AnyMethod = (...args: unknown[]) => unknown;

const ignore = () => {};

const scopeOwnedTransactionDepth = 1;

const callerIsInside = (layer: SavepointLayer) => isInsideLayer(currentScope(), layer);

export class TransactionConnection {
  private readonly dialect: Dialect;
  private readonly savepoints: SavepointStack;
  private readonly inFlight = new Set<Promise<unknown>>();
  private readonly views = new WeakSet<QueryRunner>();
  private began: Promise<void> | undefined;
  private startedTransaction = false;
  private endTurn = ignore;

  constructor(
    private readonly transaction: Transaction,
    private readonly dataSource: DataSource,
    private readonly runner: QueryRunner,
    private readonly settings: TransactionDefaults,
  ) {
    this.dialect = dialectOf(dataSource);
    this.savepoints = new SavepointStack(runner, callerIsInside);
  }

  get isFinished() {
    return this.transaction.isFinished;
  }

  get hasBegun() {
    return this.began !== undefined;
  }

  createQueryRunner(): QueryRunner {
    const { proxy } = new QueryRunnerView(this, this.runner);
    this.views.add(proxy);

    return proxy;
  }

  owns(queryRunner: QueryRunner) {
    return this.views.has(queryRunner);
  }

  createEntityManager(view: QueryRunner) {
    return this.dataSource.createEntityManager(view);
  }

  run(method: 'query' | 'stream', args: unknown[]) {
    return this.track(async () => {
      await this.enter();
      this.savepoints.assertCallerIsInsideOpenSavepoints();

      const runOnRunner = this.runner[method] as AnyMethod;
      return runOnRunner.apply(this.runner, args);
    });
  }

  openSavepoint(view: QueryRunnerView, isolationLevel: TypeormIsolationLevel) {
    return this.track(async () => {
      const requestedLevel = fromTypeormIsolationLevel(isolationLevel);
      assertJoinableIsolation(requestedLevel, this.transaction);

      await this.enter();

      return this.savepoints.openForView(view, isolationLevel);
    });
  }

  openLayerSavepoint(layer: SavepointLayer) {
    return this.track(async () => {
      await this.ensureBegun();

      return this.savepoints.openForLayer(layer);
    });
  }

  endSavepoint(savepoint: Savepoint, outcome: Outcome) {
    return this.track(() => this.savepoints.end(savepoint, outcome));
  }

  async endLayerSavepoint(savepoint: Savepoint, outcome: Outcome) {
    await this.settleInFlight();

    await this.endSavepoint(savepoint, outcome);
  }

  private async track<T>(work: () => Promise<T>): Promise<T> {
    this.transaction.assertNotFinished();

    const operation = work();
    this.inFlight.add(operation);

    try {
      return await operation;
    } finally {
      this.inFlight.delete(operation);
    }
  }

  private async settleInFlight() {
    while (this.inFlight.size > 0) await Promise.allSettled(this.inFlight);
  }

  private async enter() {
    const layers = savepointLayersFor(currentScope(), this.transaction, this.dataSource);
    const outermostFirst = layers.reverse();

    await this.ensureBegun();

    for (const layer of outermostFirst) await layer.openOn(this);
  }

  private ensureBegun() {
    if (!this.began) {
      this.assertTheOneConnectionIsFree();
      this.transaction.claim(this.dataSource);
      this.began = this.begin();
    }

    return this.began;
  }

  private assertTheOneConnectionIsFree() {
    if (!this.dialect.sharesOneQueryRunner) return;

    const scope = currentScope();
    const enclosingHoldsIt = enclosingTransactionHolds(scope, this.transaction, this.dataSource);
    if (enclosingHoldsIt) throw new SingleConnectionError(this.dialect.type);
  }

  private async begin() {
    try {
      await this.startTransaction();
    } catch (cause) {
      await this.abandon();
      throw new TransactionBeginError(describeDataSource(this.dataSource), cause);
    }
  }

  private async startTransaction() {
    const { isolationLevel, readOnly } = this.settings;
    const statements = readOnly ? this.dialect.readOnlyStatements : {};
    if (!statements) {
      throw new Error(`readOnly transactions are not supported on ${this.dialect.type}`);
    }

    if (this.dialect.sharesOneQueryRunner) {
      this.endTurn = await waitForTurnToTransact(this.dataSource);
    }

    if (statements.beforeBegin) await this.runner.query(statements.beforeBegin);

    await this.runner.startTransaction(toTypeormIsolationLevel(isolationLevel));
    this.startedTransaction = true;

    if (statements.afterBegin) await this.runner.query(statements.afterBegin);
  }

  private async abandon() {
    if (this.startedTransaction) await this.rollbackEverything().catch(ignore);

    await this.release();
  }

  async end(outcome: Outcome) {
    await this.settleInFlight();

    if (!this.began) return this.release();

    const begun = await this.began.then(
      () => true,
      () => false,
    );
    if (!begun) return;

    try {
      await this.finishTransaction(outcome);
    } finally {
      await this.release();
    }
  }

  private async finishTransaction(outcome: Outcome) {
    if (outcome === 'rollback') return this.rollbackEverything();

    try {
      this.assertSavepointsUsedInOrder();
      await this.runner.commitTransaction();
    } catch (error) {
      await this.rollbackEverything().catch(ignore);
      throw error;
    }
  }

  private assertSavepointsUsedInOrder() {
    if (this.savepoints.wasUsedInParallel) throw new ParallelSavepointError();

    const openSavepoints = transactionDepthOf(this.runner) - scopeOwnedTransactionDepth;
    if (openSavepoints > 0) {
      throw new UnfinishedSavepointError(describeDataSource(this.dataSource), openSavepoints);
    }
  }

  private async rollbackEverything() {
    while (transactionDepthOf(this.runner) > 0) await this.runner.rollbackTransaction();
  }

  private async release() {
    if (!this.dialect.sharesOneQueryRunner) await this.runner.release();

    this.endTurn();
  }
}

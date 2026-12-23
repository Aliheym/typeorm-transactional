import type { DataSource, QueryRunner } from 'typeorm';

import { currentScope } from './context';
import { isInsideWorkOf, runAsWorkOf } from './database-work';
import { type TransactionDetails, traceSavepoint, traceTransaction } from './diagnostics';
import {
  type Dialect,
  dialectOf,
  fromTypeormIsolationLevel,
  type TypeormIsolationLevel,
  toTypeormIsolationLevel,
} from './dialect';
import { isObject } from './error-causes';
import {
  ParallelSavepointError,
  SingleConnectionError,
  StreamLeftOpenError,
  TransactionBeginError,
  UnexpectedRollbackError,
  UnfinishedSavepointError,
} from './errors';
import { assertJoinableIsolation } from './isolation';
import { isReadable, OpenStreams } from './open-streams';
import type { TransactionDefaults } from './options';
import { connectionOfView, keepInsideCall, QueryRunnerView } from './query-runner-view';
import { describeDataSource, nameOf } from './registry';
import type { SavepointLayer } from './savepoint-layer';
import {
  rollbackDownTo,
  type Savepoint,
  SavepointStack,
  transactionDepthOf,
} from './savepoint-stack';
import { enclosingTransactionHolds, isInsideLayer, savepointLayersFor } from './scope';
import type { CreateQueryRunner, Outcome, Transaction } from './transaction';
import { CallTurn } from './turns';

type AnyMethod = (...args: unknown[]) => unknown;

const ignore = () => {};

const assertNoEnclosingHolder = (
  dataSource: DataSource,
  blocks: (holder: Transaction) => boolean,
) => {
  const dialect = dialectOf(dataSource);
  if (!dialect.sharesOneQueryRunner) return;

  const enclosingHoldsIt = enclosingTransactionHolds(currentScope(), dataSource, blocks);
  if (enclosingHoldsIt) throw new SingleConnectionError(dialect.type);
};

const blocksEveryQuery = () => true;

export const assertCanQueryOutsideTransactions = (dataSource: DataSource) =>
  assertNoEnclosingHolder(dataSource, blocksEveryQuery);

const assertCanBeginOnTheOneConnection = (dataSource: DataSource, own: Transaction) => {
  const blocksBegin = (holder: Transaction) => holder !== own && !holder.isFinished;

  assertNoEnclosingHolder(dataSource, blocksBegin);
};

const callerIsInside = (layer: SavepointLayer) => isInsideLayer(currentScope(), layer);

interface DriverConnection {
  once(event: string, listener: () => void): unknown;
  off(event: string, listener: () => void): unknown;
}

const isDriverConnection = (value: unknown): value is DriverConnection => {
  const candidate = value as Partial<DriverConnection> | undefined;

  return typeof candidate?.once === 'function' && typeof candidate.off === 'function';
};

const watchConnectionLoss = (runner: QueryRunner) => {
  const connection = (runner as unknown as { databaseConnection?: unknown }).databaseConnection;
  const neverLost = { happened: new Promise<void>(ignore), stopWatching: ignore };
  if (!isDriverConnection(connection)) return neverLost;

  let onLoss = ignore;
  const happened = new Promise<void>((resolve) => {
    onLoss = resolve;
  });

  connection.once('end', onLoss);
  connection.once('error', onLoss);

  const stopWatching = () => {
    connection.off('end', onLoss);
    connection.off('error', onLoss);
  };

  return { happened, stopWatching };
};

type ConnectionLoss = ReturnType<typeof watchConnectionLoss>;

const savepointEndings = { commit: 'release', rollback: 'rollback' } as const;

export class TransactionConnection {
  readonly details: TransactionDetails;
  readonly initialData: QueryRunner['data'];
  private readonly dialect: Dialect;
  private readonly savepoints: SavepointStack;
  private readonly inFlight = new Set<Promise<unknown>>();
  private readonly openStreams = new OpenStreams();
  private connectionLoss: ConnectionLoss | undefined;
  private exposedView: QueryRunner | undefined;
  private runnerRequested = false;
  private began: Promise<void> | undefined;
  holdsConnection = false;
  private ownLevel = 1;
  private firstFailedStatement: { error: unknown; level: number } | undefined;
  private readonly raisedConflicts = new WeakSet<object>();
  private endedByDatabase: { error: unknown } | undefined;
  private commitSent = false;
  private turn: CallTurn | undefined;

  constructor(
    private readonly transaction: Transaction,
    private readonly dataSource: DataSource,
    private readonly runner: QueryRunner,
    private readonly settings: TransactionDefaults,
    private readonly createRunner: CreateQueryRunner,
  ) {
    this.dialect = dialectOf(dataSource);
    this.details = {
      dataSource: nameOf(dataSource) ?? 'unregistered',
      database: this.dialect.type,
      isolationLevel: settings.isolationLevel,
      readOnly: settings.readOnly ?? false,
    };
    this.savepoints = new SavepointStack(runner, callerIsInside);
    this.initialData = runner.data;
  }

  get isFinished() {
    return this.transaction.isFinished;
  }

  private get toleratesLateWork() {
    return this.transaction.tolerances.lateQuery !== undefined;
  }

  get acceptsLateWork() {
    return this.isFinished && this.toleratesLateWork && !this.endMayWaitForCaller;
  }

  // Late work waits for the end of the transaction, so the end must never wait for late work.
  private get endMayWaitForCaller() {
    if (this.transaction.isReleased) return false;

    return this.openStreams.areOpen || isInsideWorkOf(this.transaction);
  }

  get isShared() {
    return this.dialect.sharesOneQueryRunner;
  }

  createLateRunner() {
    this.transaction.tolerances.lateQuery?.();

    return this.createRunner();
  }

  waitForEnd() {
    return this.transaction.waitForEnd();
  }

  assertCanQueryOutside() {
    assertCanQueryOutsideTransactions(this.dataSource);
  }

  private runWork<T>(work: () => Promise<T>) {
    return this.toleratesLateWork ? runAsWorkOf(this.transaction, work) : work();
  }

  get isUsed() {
    return this.runnerRequested || this.began !== undefined;
  }

  get lostToConflict() {
    const failed = this.endedByDatabase ?? this.firstFailedStatement;

    return failed !== undefined && this.dialect.isTransactionConflict(failed.error);
  }

  get mayHaveCommitted() {
    return this.commitSent && !this.lostToConflict;
  }

  lostToConflictWith(causes: readonly object[]) {
    return this.lostToConflict || causes.some((cause) => this.raisedConflicts.has(cause));
  }

  createQueryRunner() {
    this.runnerRequested = true;

    return this.createView();
  }

  get exposedQueryRunner() {
    this.exposedView ??= keepInsideCall(this.createView());

    return this.exposedView;
  }

  private createView(): QueryRunner {
    return new QueryRunnerView(this, this.runner).proxy;
  }

  owns(queryRunner: QueryRunner) {
    return connectionOfView(queryRunner) === this;
  }

  createEntityManager(view: QueryRunner) {
    return this.dataSource.createEntityManager(view);
  }

  run(method: 'query' | 'stream', args: unknown[]) {
    return this.track(async () => {
      await this.enter();
      this.savepoints.assertCallerIsInsideOpenSavepoints();

      const result = await this.runOnRunner(method, args);
      if (method === 'stream') this.watchStream(result);

      return result;
    });
  }

  private watchStream(stream: unknown) {
    if (!isReadable(stream)) return;

    this.openStreams.watch(stream, transactionDepthOf(this.runner));
    this.connectionLoss ??= watchConnectionLoss(this.runner);
    if (!this.dialect.tracksFailedStatements) return;

    stream.once('error', (error: unknown) => this.recordFailedStatement(error));
  }

  private runOnRunner(method: 'query' | 'stream', args: unknown[]) {
    const runOnRunner = this.runner[method] as AnyMethod;
    const result = runOnRunner.apply(this.runner, args) as Promise<unknown>;
    if (!this.dialect.tracksFailedStatements) return result;

    return result.catch((error: unknown) => {
      this.recordFailedStatement(error);
      throw error;
    });
  }

  private recordFailedStatement(error: unknown) {
    const isConflict = isObject(error) && this.dialect.isTransactionConflict(error);
    if (isConflict) this.raisedConflicts.add(error);

    if (this.dialect.abortsOnFailedStatement) {
      this.firstFailedStatement ??= { error, level: transactionDepthOf(this.runner) };
    }

    if (this.dialect.endsTransactionOnError?.(error)) this.endedByDatabase ??= { error };
  }

  private assertNotEndedByDatabase() {
    const ended = this.endedByDatabase;
    if (ended) throw new UnexpectedRollbackError(ended.error, 'endedByDatabase');
  }

  openSavepoint(view: QueryRunnerView, isolationLevel: TypeormIsolationLevel) {
    return this.track(async () => {
      await this.enter();

      const requestedLevel = fromTypeormIsolationLevel(isolationLevel);
      assertJoinableIsolation(requestedLevel, this.transaction.isolationLevel);

      return traceSavepoint('create', this.details, () =>
        this.savepoints.openForView(view, isolationLevel),
      );
    });
  }

  openLayerSavepoint(layer: SavepointLayer) {
    return this.track(async () => {
      await this.ensureBegun();

      return traceSavepoint('create', this.details, () => this.savepoints.openForLayer(layer));
    });
  }

  endSavepoint(savepoint: Savepoint, outcome: Outcome) {
    return this.track(async () => {
      await traceSavepoint(savepointEndings[outcome], this.details, () =>
        this.savepoints.end(savepoint, outcome),
      );

      if (outcome === 'rollback') this.forgetFailuresFrom(savepoint.level);
    });
  }

  private forgetFailuresFrom(level: number) {
    const failed = this.firstFailedStatement;
    if (failed && failed.level >= level) this.firstFailedStatement = undefined;
  }

  async endLayerSavepoint(savepoint: Savepoint, outcome: Outcome) {
    await this.settleInFlight();

    const leftStreamsUnread = await this.closeStreamsOpenedFrom(savepoint.level, outcome);
    if (!leftStreamsUnread) return this.endSavepoint(savepoint, outcome);

    await this.endSavepoint(savepoint, 'rollback');
    throw this.streamLeftOpenError();
  }

  private async closeStreamsOpenedFrom(level: number, outcome: Outcome) {
    if (!this.connectionLoss) return false;

    return this.openStreams.closeOpenedFrom(level, outcome, this.connectionLoss.happened);
  }

  private streamLeftOpenError() {
    return new StreamLeftOpenError(describeDataSource(this.dataSource));
  }

  private async track<T>(work: () => Promise<T>): Promise<T> {
    this.transaction.assertNotFinished();

    const operation = this.runWork(work);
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
    this.assertNotEndedByDatabase();

    const layers = savepointLayersFor(currentScope(), this.transaction, this.dataSource);
    const outermostFirst = layers.reverse();

    await this.ensureBegun();

    for (const layer of outermostFirst) await layer.openOn(this);
  }

  private ensureBegun() {
    if (!this.began) {
      assertCanBeginOnTheOneConnection(this.dataSource, this.transaction);
      this.transaction.claim(this.dataSource);
      this.holdsConnection = true;
      this.began = this.begin();
    }

    return this.began;
  }

  private async begin() {
    try {
      await traceTransaction('begin', this.details, () => this.startTransaction());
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

    if (this.dialect.sharesOneQueryRunner) this.turn = await CallTurn.waitFor(this.dataSource);

    if (statements.beforeBegin) await this.runner.query(statements.beforeBegin);

    this.ownLevel = transactionDepthOf(this.runner) + 1;
    await this.runner.startTransaction(toTypeormIsolationLevel(isolationLevel));

    if (statements.afterBegin) await this.runner.query(statements.afterBegin);
  }

  private async abandon() {
    await this.rollbackEverything().catch(ignore);
    await this.rollbackUncountedTransaction().catch(ignore);

    await this.release();
  }

  // TypeORM counts a transaction only once its isolation level is set: a refused level leaves one open.
  // On a query runner that others share, a transaction it doesn't count may be theirs.
  private async rollbackUncountedTransaction() {
    if (this.dialect.sharesOneQueryRunner) return;

    const { runner } = this;
    const isOpenButUncounted = runner.isTransactionActive && transactionDepthOf(runner) === 0;
    if (isOpenButUncounted) await runner.rollbackTransaction();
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
      await this.runWork(() => this.whileEndingCall(() => this.finishTransaction(outcome)));
    } finally {
      await this.release();
    }
  }

  private whileEndingCall(end: () => Promise<void>) {
    return this.turn ? this.turn.runWhileEnding(end) : end();
  }

  private async finishTransaction(outcome: Outcome) {
    const leftStreamsUnread = await this.closeStreamsOpenedFrom(this.ownLevel, outcome);
    if (outcome === 'rollback') return this.rollbackEverything();

    if (leftStreamsUnread) {
      await this.rollbackEverything();
      throw this.streamLeftOpenError();
    }

    try {
      this.assertNotEndedByDatabase();
      this.assertSavepointsUsedInOrder();
      await this.assertNotAbortedByFailedStatement();
      await traceTransaction('commit', this.details, () => this.commit());
    } catch (error) {
      await this.rollbackEverything().catch(ignore);
      throw error;
    }
  }

  private async commit() {
    this.commitSent = true;

    try {
      await this.runner.commitTransaction();
    } catch (error) {
      this.recordFailedStatement(error);
      throw error;
    }
  }

  private async assertNotAbortedByFailedStatement() {
    const failed = this.firstFailedStatement;
    if (!failed) return;

    try {
      await this.runner.query('SELECT 1');
    } catch {
      const { silentRollback } = this.transaction.tolerances;
      if (!silentRollback) throw new UnexpectedRollbackError(failed.error, 'failedStatement');

      silentRollback();
    }
  }

  private assertSavepointsUsedInOrder() {
    if (this.savepoints.wasUsedInParallel) throw new ParallelSavepointError();

    const openSavepoints = transactionDepthOf(this.runner) - this.ownLevel;
    if (openSavepoints > 0) {
      throw new UnfinishedSavepointError(describeDataSource(this.dataSource), openSavepoints);
    }
  }

  private async rollbackEverything() {
    const hasNothingToRollBack = transactionDepthOf(this.runner) < this.ownLevel;
    if (hasNothingToRollBack) return;

    await traceTransaction('rollback', this.details, () =>
      rollbackDownTo(this.runner, this.ownLevel),
    );
  }

  private async release() {
    this.connectionLoss?.stopWatching();
    this.connectionLoss = undefined;
    if (!this.dialect.sharesOneQueryRunner) await this.runner.release();

    this.holdsConnection = false;
    this.turn?.end();
  }
}

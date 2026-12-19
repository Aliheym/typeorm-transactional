import type { DataSource, EntityManager, QueryRunner } from 'typeorm';

import { type Dialect, dialectOf, toTypeormIsolationLevel, waitForTurnToTransact } from './dialect';
import {
  TransactionBeginError,
  TransactionOwnershipError,
  UnfinishedSavepointError,
} from './errors';
import type { TransactionDefaults } from './options';
import { describeDataSource } from './registry';
import type { Outcome, Transaction } from './transaction';

type AnyMethod = (...args: unknown[]) => unknown;

const ignore = () => {};

const scopeOwnedTransactionDepth = 1;

const transactionDepthOf = (runner: QueryRunner) =>
  (runner as unknown as { transactionDepth: number }).transactionDepth;

export class TransactionConnection {
  private readonly dialect: Dialect;
  private readonly inFlight = new Set<Promise<unknown>>();
  private began: Promise<void> | undefined;
  private view: QueryRunner | undefined;
  private manager: EntityManager | undefined;
  private endTurn = ignore;

  constructor(
    private readonly transaction: Transaction,
    private readonly dataSource: DataSource,
    private readonly runner: QueryRunner,
    private readonly settings: TransactionDefaults,
  ) {
    this.dialect = dialectOf(dataSource);
  }

  createQueryRunner(): QueryRunner {
    this.view ??= this.createView();

    return this.view;
  }

  private createView(): QueryRunner {
    const overrides: Record<PropertyKey, unknown> = {
      query: this.afterBegin('query'),
      stream: this.afterBegin('stream'),
      startTransaction: this.afterBegin('startTransaction'),
      commitTransaction: this.ifSavepointOpen('commitTransaction'),
      rollbackTransaction: this.ifSavepointOpen('rollbackTransaction'),
      release: async () => {},
    };

    return new Proxy(this.runner, {
      get: (target, property, receiver) => {
        if (Object.hasOwn(overrides, property)) return overrides[property];

        if (this.transaction.isFinished) return Reflect.get(target, property, receiver);

        return this.whileOpen(property, () => Reflect.get(target, property, receiver));
      },
    });
  }

  private whileOpen(property: PropertyKey, readFromRunner: () => unknown) {
    switch (property) {
      case 'manager':
        this.manager ??= this.dataSource.createEntityManager(this.createQueryRunner());
        return this.manager;
      case 'isTransactionActive':
        return true;
      case 'isReleased':
        return false;
      default:
        return readFromRunner();
    }
  }

  private afterBegin(method: 'query' | 'stream' | 'startTransaction') {
    return (...args: unknown[]) =>
      this.track(async () => {
        await this.enter();

        const run = this.runner[method] as AnyMethod;
        return run.apply(this.runner, args);
      });
  }

  private ifSavepointOpen(method: 'commitTransaction' | 'rollbackTransaction') {
    return () =>
      this.track(async () => {
        const savepointIsOpen = transactionDepthOf(this.runner) > scopeOwnedTransactionDepth;
        if (!savepointIsOpen) throw new TransactionOwnershipError(method);

        await this.runner[method]();
      });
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

  private enter() {
    if (!this.began) {
      this.transaction.claim(this.dataSource);
      this.began = this.begin();
    }

    return this.began;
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
    if (!statements)
      throw new Error(`readOnly transactions are not supported on ${this.dialect.type}`);

    if (this.dialect.sharesOneQueryRunner) {
      this.endTurn = await waitForTurnToTransact(this.dataSource);
    }

    if (statements.beforeBegin) await this.runner.query(statements.beforeBegin);

    await this.runner.startTransaction(toTypeormIsolationLevel(isolationLevel));

    if (statements.afterBegin) await this.runner.query(statements.afterBegin);
  }

  private async abandon() {
    if (this.runner.isTransactionActive) await this.rollbackEverything().catch(ignore);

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
      this.assertNoSavepointLeftOpen();
      await this.runner.commitTransaction();
    } catch (error) {
      await this.rollbackEverything().catch(ignore);
      throw error;
    }
  }

  private assertNoSavepointLeftOpen() {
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

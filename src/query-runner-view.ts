import type { EntityManager, QueryRunner } from 'typeorm';

import type { TransactionConnection } from './connection';
import type { TypeormIsolationLevel } from './dialect';
import { TransactionOwnershipError } from './errors';
import { LateRunner } from './late-runner';
import type { Savepoint } from './savepoint-stack';

const views = new WeakMap<QueryRunner, QueryRunnerView>();

export const connectionOfView = (queryRunner: QueryRunner) => views.get(queryRunner)?.connection;

export const keepInsideCall = (queryRunner: QueryRunner) => {
  views.get(queryRunner)?.keepInsideCall();

  return queryRunner;
};

export class QueryRunnerView {
  readonly proxy: QueryRunner;
  private readonly openedSavepoints: Savepoint[] = [];
  private belongsToCall = false;
  private late: LateRunner | undefined;
  private data: QueryRunner['data'] | undefined;
  private lastOpenFailed = false;
  private manager: EntityManager | undefined;
  private broadcaster: QueryRunner['broadcaster'] | undefined;

  constructor(
    readonly connection: TransactionConnection,
    private readonly runner: QueryRunner,
  ) {
    const overrides: Record<PropertyKey, unknown> = {
      query: (...args: unknown[]) => this.run('query', args),
      stream: (...args: unknown[]) => this.run('stream', args),
      startTransaction: (isolationLevel?: TypeormIsolationLevel) =>
        this.openSavepoint(isolationLevel),
      commitTransaction: () => this.commitSavepoint(),
      rollbackTransaction: () => this.rollbackSavepoint(),
      release: () => this.release(),
      connect: () => this.connect(),
    };

    const isDisposable = Symbol.asyncDispose in runner;
    if (isDisposable) overrides[Symbol.asyncDispose] = () => this.dispose();

    this.proxy = new Proxy(runner, {
      get: (target, property, receiver) => {
        if (Object.hasOwn(overrides, property)) return overrides[property];

        switch (property) {
          case 'manager':
            return this.managerForCaller();
          case 'broadcaster':
            return this.broadcasterForCaller();
          case 'isReleased':
            return this.isReleased();
          case 'isTransactionActive':
            return this.isTransactionActive();
        }

        if (this.runsLate) return this.leaveCall().get(property);

        return Reflect.get(target, property, receiver);
      },
      set: (target, property, value) => {
        if (this.runsLate) return this.leaveCall().set(property, value);

        if (property === 'data') this.data = value;

        return Reflect.set(target, property, value);
      },
    });
    views.set(this.proxy, this);
  }

  private managerForCaller() {
    this.manager ??= this.connection.createEntityManager(this.proxy);

    return this.manager;
  }

  private broadcasterForCaller() {
    const endsWithCall = this.connection.isFinished && !this.runsLate;
    if (endsWithCall) return this.runner.broadcaster;

    this.broadcaster ??= new Proxy(this.runner.broadcaster, {
      get: (target, property, receiver) => {
        if (property === 'queryRunner') return this.proxy;

        return Reflect.get(target, property, receiver);
      },
    });

    return this.broadcaster;
  }

  keepInsideCall() {
    this.belongsToCall = true;
  }

  /**
   * On /compat, work that outlives its call goes on with a query runner of its own, as in plain TypeORM.
   * A write that was told it has a transaction can't: its first half is in the call.
   */
  private get runsLate() {
    if (this.late) return true;

    const isFreeToLeave = !this.belongsToCall && this.openedSavepoints.length === 0;

    return isFreeToLeave && this.connection.acceptsLateWork;
  }

  private leaveCall() {
    this.late ??= new LateRunner(this.connection, this.data ?? this.connection.initialData);

    return this.late;
  }

  private isTransactionActive() {
    if (this.runsLate) return this.leaveCall().isTransactionActive;

    const isActive = !this.connection.isFinished || this.runner.isTransactionActive;
    if (isActive) this.belongsToCall = true;

    return isActive;
  }

  // TypeORM keeps using a query runner that isn't released, for example to load a lazy relation.
  private isReleased() {
    if (this.late) return this.late.get('isReleased');

    return this.connection.isFinished;
  }

  private async connect() {
    if (this.runsLate) return this.leaveCall().connect();

    return this.runner.connect();
  }

  private async release() {
    this.belongsToCall = true;

    await this.late?.release();
  }

  private async dispose() {
    this.belongsToCall = true;

    await this.late?.dispose();
  }

  private consumeOpenFailure() {
    const failed = this.lastOpenFailed;
    this.lastOpenFailed = false;

    return failed;
  }

  private run(method: 'query' | 'stream', args: unknown[]) {
    this.consumeOpenFailure();

    if (this.runsLate) return this.leaveCall().run(method, args);

    return this.connection.run(method, args);
  }

  private async openSavepoint(isolationLevel: TypeormIsolationLevel) {
    this.consumeOpenFailure();

    if (this.runsLate) return this.startLateTransaction(isolationLevel);

    try {
      const savepoint = await this.connection.openSavepoint(this, isolationLevel);
      this.openedSavepoints.push(savepoint);
    } catch (error) {
      this.lastOpenFailed = true;
      throw error;
    }
  }

  private async startLateTransaction(isolationLevel: TypeormIsolationLevel) {
    const late = this.leaveCall();

    try {
      await late.startTransaction(isolationLevel);
    } catch (error) {
      this.lastOpenFailed = !late.isTransactionActive;
      throw error;
    }
  }

  private ownSavepoint(method: 'commitTransaction' | 'rollbackTransaction') {
    const savepoint = this.openedSavepoints.at(-1);
    if (!savepoint) throw new TransactionOwnershipError(method);

    return savepoint;
  }

  private async commitSavepoint() {
    this.consumeOpenFailure();

    if (this.runsLate) return this.leaveCall().commitTransaction();

    const savepoint = this.ownSavepoint('commitTransaction');

    await this.connection.endSavepoint(savepoint, 'commit');
    this.openedSavepoints.pop();
  }

  private async rollbackSavepoint() {
    if (this.consumeOpenFailure()) return;

    if (this.runsLate) return this.leaveCall().rollbackTransaction();

    const savepoint = this.ownSavepoint('rollbackTransaction');

    try {
      await this.connection.endSavepoint(savepoint, 'rollback');
    } finally {
      this.openedSavepoints.pop();
    }
  }
}

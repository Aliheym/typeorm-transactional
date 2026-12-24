import type { EntityManager, QueryRunner } from 'typeorm';

import type { TransactionConnection } from './connection';
import type { TypeormIsolationLevel } from './dialect';
import { TransactionOwnershipError } from './errors';
import type { Savepoint } from './savepoint-stack';

const connectionByView = new WeakMap<QueryRunner, TransactionConnection>();

export const connectionOfView = (queryRunner: QueryRunner) => connectionByView.get(queryRunner);

const releaseNothing = async () => {};

export class QueryRunnerView {
  readonly proxy: QueryRunner;
  private readonly openedSavepoints: Savepoint[] = [];
  private lastOpenFailed = false;
  private manager: EntityManager | undefined;
  private broadcaster: QueryRunner['broadcaster'] | undefined;

  constructor(
    private readonly connection: TransactionConnection,
    runner: QueryRunner,
  ) {
    const overrides: Record<PropertyKey, unknown> = {
      query: (...args: unknown[]) => this.run('query', args),
      stream: (...args: unknown[]) => this.run('stream', args),
      startTransaction: (isolationLevel?: TypeormIsolationLevel) =>
        this.openSavepoint(isolationLevel),
      commitTransaction: () => this.commitSavepoint(),
      rollbackTransaction: () => this.rollbackSavepoint(),
      release: releaseNothing,
      connect: () => runner.connect(),
    };

    const isDisposable = Symbol.asyncDispose in runner;
    if (isDisposable) overrides[Symbol.asyncDispose] = releaseNothing;

    this.proxy = new Proxy(runner, {
      get: (target, property, receiver) => {
        if (Object.hasOwn(overrides, property)) return overrides[property];

        if (connection.isFinished) return Reflect.get(target, property, receiver);

        switch (property) {
          case 'manager':
            return this.managerForCaller();
          case 'broadcaster':
            return this.broadcasterForCaller(target);
          case 'isTransactionActive':
            return true;
          case 'isReleased':
            return false;
          default:
            return Reflect.get(target, property, receiver);
        }
      },
    });
    connectionByView.set(this.proxy, connection);
  }

  private managerForCaller() {
    this.manager ??= this.connection.createEntityManager(this.proxy);

    return this.manager;
  }

  private broadcasterForCaller(runner: QueryRunner) {
    this.broadcaster ??= new Proxy(runner.broadcaster, {
      get: (target, property, receiver) => {
        if (property === 'queryRunner') return this.proxy;

        return Reflect.get(target, property, receiver);
      },
    });

    return this.broadcaster;
  }

  private consumeOpenFailure() {
    const failed = this.lastOpenFailed;
    this.lastOpenFailed = false;

    return failed;
  }

  private run(method: 'query' | 'stream', args: unknown[]) {
    this.consumeOpenFailure();

    return this.connection.run(method, args);
  }

  private async openSavepoint(isolationLevel: TypeormIsolationLevel) {
    this.consumeOpenFailure();

    try {
      const savepoint = await this.connection.openSavepoint(this, isolationLevel);
      this.openedSavepoints.push(savepoint);
    } catch (error) {
      this.lastOpenFailed = true;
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

    const savepoint = this.ownSavepoint('commitTransaction');

    await this.connection.endSavepoint(savepoint, 'commit');
    this.openedSavepoints.pop();
  }

  private async rollbackSavepoint() {
    if (this.consumeOpenFailure()) return;

    const savepoint = this.ownSavepoint('rollbackTransaction');

    try {
      await this.connection.endSavepoint(savepoint, 'rollback');
    } finally {
      this.openedSavepoints.pop();
    }
  }
}

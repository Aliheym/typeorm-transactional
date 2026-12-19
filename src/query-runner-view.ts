import type { EntityManager, QueryRunner } from 'typeorm';

import type { TransactionConnection } from './connection';
import type { TypeormIsolationLevel } from './dialect';
import { TransactionOwnershipError } from './errors';
import type { Savepoint } from './savepoint-stack';

export class QueryRunnerView {
  readonly proxy: QueryRunner;
  private readonly openedSavepoints: Savepoint[] = [];
  private failedOpens = 0;
  private manager: EntityManager | undefined;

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
      release: async () => {},
    };

    this.proxy = new Proxy(runner, {
      get: (target, property, receiver) => {
        if (Object.hasOwn(overrides, property)) return overrides[property];

        if (connection.isFinished) return Reflect.get(target, property, receiver);

        switch (property) {
          case 'manager':
            return this.managerForCaller();
          case 'isTransactionActive':
            return true;
          case 'isReleased':
            return false;
          default:
            return Reflect.get(target, property, receiver);
        }
      },
    });
  }

  private managerForCaller() {
    this.manager ??= this.connection.createEntityManager(this.proxy);
    this.enterOwnSavepoint();

    return this.manager;
  }

  private run(method: 'query' | 'stream', args: unknown[]) {
    this.enterOwnSavepoint();

    return this.connection.run(method, args);
  }

  private enterOwnSavepoint() {
    const ownSavepoint = this.openedSavepoints.at(-1);
    if (ownSavepoint) this.connection.enterSavepointOnFirstUse(ownSavepoint);
  }

  private async openSavepoint(isolationLevel: TypeormIsolationLevel) {
    try {
      const savepoint = await this.connection.openSavepoint(this, isolationLevel);
      this.openedSavepoints.push(savepoint);
    } catch (error) {
      this.failedOpens += 1;
      throw error;
    }
  }

  private ownSavepoint(method: 'commitTransaction' | 'rollbackTransaction') {
    const savepoint = this.openedSavepoints.at(-1);
    if (!savepoint) throw new TransactionOwnershipError(method);

    return savepoint;
  }

  private async commitSavepoint() {
    const savepoint = this.ownSavepoint('commitTransaction');

    await this.connection.endSavepoint(savepoint, 'commit');
    this.openedSavepoints.pop();
  }

  private async rollbackSavepoint() {
    if (this.failedOpens > 0) {
      this.failedOpens -= 1;
      return;
    }

    const savepoint = this.ownSavepoint('rollbackTransaction');

    try {
      await this.connection.endSavepoint(savepoint, 'rollback');
    } finally {
      this.openedSavepoints.pop();
    }
  }
}

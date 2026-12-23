import type { QueryRunner } from 'typeorm';

import type { TransactionConnection } from './connection';
import type { TypeormIsolationLevel } from './dialect';
import { TransactionAlreadyFinishedError } from './errors';

type AnyMethod = (...args: unknown[]) => Promise<unknown>;

type Dispose = (this: QueryRunner) => Promise<void>;

/**
 * The query runner that work goes on with once its call has ended.
 * With a single connection it's the one that every call uses, so it must not start or end transactions on it.
 */
export class LateRunner {
  private readonly runner: QueryRunner;
  private readonly callEnded: Promise<void>;
  private starting: Promise<void> | undefined;

  constructor(
    private readonly connection: TransactionConnection,
    data: QueryRunner['data'],
  ) {
    this.runner = connection.createLateRunner();
    this.callEnded = connection.waitForEnd();
    if (!connection.isShared) this.runner.data = data;
  }

  get isTransactionActive() {
    if (this.starting !== undefined) return true;

    return !this.connection.isShared && this.runner.isTransactionActive;
  }

  get(property: PropertyKey) {
    return Reflect.get(this.runner, property);
  }

  set(property: PropertyKey, value: unknown) {
    const isSetByNewManager = property === 'manager';
    if (isSetByNewManager) return true;

    return Reflect.set(this.runner, property, value);
  }

  private async whenReady() {
    await this.callEnded;
    this.connection.assertCanQueryOutside();

    return this.runner;
  }

  async connect() {
    const runner = await this.whenReady();

    return runner.connect();
  }

  async run(method: 'query' | 'stream', args: unknown[]) {
    const runner = await this.whenReady();
    await this.starting?.catch(() => {});

    return (runner[method] as AnyMethod).apply(runner, args);
  }

  async startTransaction(isolationLevel: TypeormIsolationLevel) {
    this.assertOwnConnection();

    this.starting = this.startOnceReady(isolationLevel);

    try {
      await this.starting;
    } finally {
      this.starting = undefined;
    }
  }

  private async startOnceReady(isolationLevel: TypeormIsolationLevel) {
    const runner = await this.whenReady();

    await runner.startTransaction(isolationLevel);
  }

  async commitTransaction() {
    this.assertOwnConnection();

    await this.runner.commitTransaction();
  }

  async rollbackTransaction() {
    this.assertOwnConnection();

    await this.runner.rollbackTransaction();
  }

  private assertOwnConnection() {
    if (this.connection.isShared) throw new TransactionAlreadyFinishedError();
  }

  async release() {
    if (!this.connection.isShared) await this.runner.release();
  }

  async dispose() {
    if (this.connection.isShared) return;

    const dispose: Dispose = Reflect.get(this.runner, Symbol.asyncDispose);
    await dispose.call(this.runner);
  }
}

import type { TransactionConnection } from './connection';
import { endEach } from './end-each';
import { TransactionAlreadyFinishedError } from './errors';
import { HookCollection } from './hook-collection';
import {
  markRollbackOnly,
  type RollbackOnly,
  type RollbackUnit,
  requestRollback,
} from './rollback-unit';
import type { Savepoint } from './savepoint-stack';
import type { Outcome, Transaction } from './transaction';

const openedOrUndefined = (savepoint: Promise<Savepoint>) =>
  savepoint.then(
    (opened) => opened,
    () => undefined,
  );

export class SavepointLayer implements RollbackUnit {
  private readonly savepoints = new Map<TransactionConnection, Promise<Savepoint>>();
  readonly hooks = new HookCollection();
  rollbackOnly: RollbackOnly | undefined;
  private ended = false;

  constructor(readonly transaction: Transaction) {}

  get isFinished() {
    return this.ended || this.transaction.isFinished;
  }

  markRollbackOnly(cause: unknown, failedCall?: string) {
    markRollbackOnly(this, cause, failedCall);
  }

  requestRollback() {
    requestRollback(this);
  }

  openOn(connection: TransactionConnection) {
    if (this.ended) throw new TransactionAlreadyFinishedError();

    const existing = this.savepoints.get(connection);
    if (existing !== undefined) return existing;

    const savepoint = connection.openLayerSavepoint(this);
    this.savepoints.set(connection, savepoint);

    return savepoint;
  }

  async end(outcome: Outcome) {
    this.ended = true;

    await endEach(this.savepoints, async ([connection, pending]) => {
      const savepoint = await openedOrUndefined(pending);
      if (savepoint) await connection.endLayerSavepoint(savepoint, outcome);
    });
  }
}

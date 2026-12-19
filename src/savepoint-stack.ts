import type { QueryRunner } from 'typeorm';

import type { TypeormIsolationLevel } from './dialect';
import { ParallelSavepointError } from './errors';
import type { Outcome } from './transaction';

export interface Savepoint {
  readonly opener: object;
  readonly level: number;
  opened: boolean;
  entered: boolean;
}

export const transactionDepthOf = (runner: QueryRunner) =>
  (runner as unknown as { transactionDepth: number }).transactionDepth;

export class SavepointStack {
  private readonly savepoints: Savepoint[] = [];
  wasUsedInParallel = false;

  constructor(
    private readonly runner: QueryRunner,
    private readonly callerIsInside: (savepoint: Savepoint) => boolean,
  ) {}

  get innermost() {
    return this.savepoints.at(-1);
  }

  async open(opener: object, entered: boolean, isolationLevel?: TypeormIsolationLevel) {
    this.assertNotParallel();

    const level = transactionDepthOf(this.runner) + 1;
    const savepoint: Savepoint = { opener, level, opened: false, entered };
    this.savepoints.push(savepoint);

    try {
      await this.runner.startTransaction(isolationLevel);
    } catch (error) {
      this.forget(savepoint);
      throw error;
    }

    savepoint.opened = true;

    return savepoint;
  }

  async end(savepoint: Savepoint, outcome: Outcome) {
    if (this.innermost !== savepoint) return this.endOutOfOrder(savepoint, outcome);

    try {
      await this.endInnermost(outcome);
    } finally {
      this.forgetEnded();
    }
  }

  private assertNotParallel() {
    const { innermost } = this;
    if (!innermost) return;

    const isStillOpening = !innermost.opened;
    const belongsToAnotherCall = innermost.entered && !this.callerIsInside(innermost);
    if (isStillOpening || belongsToAnotherCall) throw new ParallelSavepointError();
  }

  private endInnermost(outcome: Outcome) {
    if (outcome === 'commit') return this.runner.commitTransaction();

    return this.runner.rollbackTransaction();
  }

  private async endOutOfOrder(savepoint: Savepoint, outcome: Outcome) {
    this.wasUsedInParallel = true;

    if (outcome === 'commit') throw new ParallelSavepointError();

    try {
      while (transactionDepthOf(this.runner) >= savepoint.level) {
        await this.runner.rollbackTransaction();
      }
    } finally {
      this.forgetEnded();
    }
  }

  private forget(savepoint: Savepoint) {
    const index = this.savepoints.indexOf(savepoint);
    if (index !== -1) this.savepoints.splice(index, 1);
  }

  private forgetEnded() {
    const depth = transactionDepthOf(this.runner);
    const isEnded = (savepoint: Savepoint) => savepoint.opened && savepoint.level > depth;

    while (this.innermost && isEnded(this.innermost)) this.savepoints.pop();
  }
}

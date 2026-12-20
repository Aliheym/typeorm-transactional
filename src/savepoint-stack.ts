import type { QueryRunner } from 'typeorm';

import type { TypeormIsolationLevel } from './dialect';
import { ParallelSavepointError, TransactionAlreadyFinishedError } from './errors';
import type { SavepointLayer } from './savepoint-layer';
import type { Outcome } from './transaction';

const keepOriginalError = () => {};

export interface Savepoint {
  readonly opener: object;
  readonly layer: SavepointLayer | undefined;
  readonly level: number;
  opened: boolean;
}

export const transactionDepthOf = (runner: QueryRunner) =>
  (runner as unknown as { transactionDepth: number }).transactionDepth;

export const rollbackDownTo = async (runner: QueryRunner, level: number) => {
  while (transactionDepthOf(runner) >= level) await runner.rollbackTransaction();
};

export class SavepointStack {
  private readonly savepoints: Savepoint[] = [];
  private usedInParallel = false;

  constructor(
    private readonly runner: QueryRunner,
    private readonly callerIsInside: (layer: SavepointLayer) => boolean,
  ) {}

  get wasUsedInParallel() {
    return this.usedInParallel;
  }

  openForView(view: object, isolationLevel: TypeormIsolationLevel) {
    return this.open(view, undefined, isolationLevel);
  }

  openForLayer(layer: SavepointLayer) {
    return this.open(layer, layer, undefined);
  }

  assertCallerIsInsideOpenSavepoints() {
    const innermostLayer = this.innermostLayer();
    const belongsToAnotherCall =
      innermostLayer !== undefined && !this.callerIsInside(innermostLayer);
    if (belongsToAnotherCall) throw new ParallelSavepointError();
  }

  private innermostLayer() {
    for (let index = this.savepoints.length - 1; index >= 0; index -= 1) {
      const layer = this.savepoints[index]?.layer;
      if (layer) return layer;
    }

    return undefined;
  }

  private get innermost() {
    return this.savepoints.at(-1);
  }

  private async open(
    opener: object,
    layer: SavepointLayer | undefined,
    isolationLevel: TypeormIsolationLevel,
  ) {
    this.assertNotParallel(opener);

    const level = transactionDepthOf(this.runner) + 1;
    const savepoint: Savepoint = { opener, layer, level, opened: false };
    this.savepoints.push(savepoint);

    try {
      await this.runner.startTransaction(isolationLevel);
    } catch (error) {
      await this.undoPartialOpen(savepoint).catch(keepOriginalError);
      throw error;
    }

    savepoint.opened = true;

    return savepoint;
  }

  async end(savepoint: Savepoint, outcome: Outcome) {
    if (this.innermost !== savepoint) return this.endNotInnermost(savepoint, outcome);

    try {
      await this.endInnermost(outcome);
    } catch (error) {
      await rollbackDownTo(this.runner, savepoint.level).catch(keepOriginalError);
      throw error;
    } finally {
      this.forgetEnded();
    }
  }

  private assertNotParallel(opener: object) {
    try {
      this.assertInnermostIsOpened();
      this.assertCallerIsInsideOpenSavepoints();
    } catch (error) {
      const openerHoldsSavepoint = this.savepoints.some((savepoint) => savepoint.opener === opener);
      if (openerHoldsSavepoint) this.usedInParallel = true;

      throw error;
    }
  }

  private assertInnermostIsOpened() {
    const isStillOpening = this.innermost?.opened === false;
    if (isStillOpening) throw new ParallelSavepointError();
  }

  private endInnermost(outcome: Outcome) {
    if (outcome === 'commit') return this.runner.commitTransaction();

    return this.runner.rollbackTransaction();
  }

  private endNotInnermost(savepoint: Savepoint, outcome: Outcome) {
    const wasUnwound = !this.savepoints.includes(savepoint);
    if (wasUnwound) return this.endUnwound(outcome);

    return this.endOutOfOrder(savepoint, outcome);
  }

  private endUnwound(outcome: Outcome) {
    if (outcome === 'commit') throw new TransactionAlreadyFinishedError();
  }

  private async endOutOfOrder(savepoint: Savepoint, outcome: Outcome) {
    const unwindsItsLayer = outcome === 'rollback' && savepoint.layer !== undefined;
    if (!unwindsItsLayer) this.usedInParallel = true;

    if (outcome === 'commit') throw new ParallelSavepointError();

    try {
      await rollbackDownTo(this.runner, savepoint.level);
    } finally {
      this.forgetEnded();
    }
  }

  private async undoPartialOpen(savepoint: Savepoint) {
    this.forget(savepoint);

    await rollbackDownTo(this.runner, savepoint.level);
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

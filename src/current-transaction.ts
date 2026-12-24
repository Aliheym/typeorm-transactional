import type { DataSource, EntityManager } from 'typeorm';

import { currentScope } from './context';
import { AmbiguousDataSourceError, RollbackRequestedError } from './errors';
import type { DataSourceReference } from './options';
import { enlistsImplicitly, resolveDataSource, soleImplicitDataSource } from './registry';
import type { RollbackUnit } from './rollback-unit';
import { liveUnitOn, ownUnit } from './scope';

export interface CurrentTransaction {
  readonly isNew: boolean;
  readonly manager: EntityManager;
  setRollbackOnly(): void;
}

const managerOf = (unit: RollbackUnit, dataSource: DataSource | undefined) => {
  const target = dataSource ?? unit.transaction.dataSource ?? soleImplicitDataSource();
  if (!target) throw new AmbiguousDataSourceError();

  return target.manager;
};

export const currentTransaction = (
  dataSource?: DataSourceReference,
): CurrentTransaction | undefined => {
  const scope = currentScope();
  const resolved = dataSource === undefined ? undefined : resolveDataSource(dataSource);
  const acceptUnclaimed = resolved !== undefined && enlistsImplicitly(resolved);
  const unit = liveUnitOn(scope, resolved, acceptUnclaimed);
  if (!unit) return undefined;

  const isNew = ownUnit(scope) === unit;

  return {
    isNew,
    get manager() {
      return managerOf(unit, resolved);
    },
    setRollbackOnly() {
      if (isNew) {
        unit.requestRollback();
        return;
      }

      unit.markRollbackOnly(new RollbackRequestedError());
    },
  };
};

import { currentScope } from '../context';
import { isTransactionalError } from '../errors';
import type { TransactionOptions } from '../options';
import { hasSeveralDataSources } from '../registry';
import { runTolerating, type Work } from '../run-in-transaction';
import { liveUnitOn } from '../scope';
import type { Tolerances } from '../tolerances';
import { methodDecorator } from '../transactional';
import { type AnyMethod, wrapMethod } from '../wrap-in-transaction';
import { runInsideCallContext } from './context';
import {
  warnCaughtFailureCommitted,
  warnCommitRolledBack,
  warnDefaultDataSourceAssumed,
  warnIsolationMismatchIgnored,
  warnLateWork,
} from './deprecations';
import { isLegacy } from './legacy-behaviour';
import { Propagation, toCoreOptions, type WrapInTransactionOptions } from './options';

const legacyTolerances = (): Tolerances => {
  const tolerances: Tolerances = {};

  if (isLegacy('commitAfterCaughtFailure')) {
    tolerances.caughtFailure = warnCaughtFailureCommitted;
    tolerances.silentRollback = warnCommitRolledBack;
  }

  if (isLegacy('ignoreIsolationMismatch')) {
    tolerances.isolationMismatch = warnIsolationMismatchIgnored;
  }

  if (isLegacy('allowLateWork')) {
    tolerances.lateQuery = warnLateWork;
  }

  return tolerances;
};

const joinsTransactionWithoutDataSource = ({
  propagation = Propagation.REQUIRED,
}: WrapInTransactionOptions) => {
  if (propagation !== Propagation.REQUIRED) return false;

  const enclosing = liveUnitOn(currentScope(), undefined, false);

  return enclosing !== undefined && enclosing.transaction.dataSource === undefined;
};

const dataSourceFor = (options: WrapInTransactionOptions) => {
  const { connectionName } = options;
  const isAssumed = connectionName === undefined && isLegacy('assumeDefaultDataSource');
  if (!isAssumed) return connectionName;

  if (hasSeveralDataSources()) warnDefaultDataSourceAssumed();

  return joinsTransactionWithoutDataSource(options) ? undefined : 'default';
};

const restoreLegacyName = (error: unknown) => {
  const existedIn0x =
    isTransactionalError(error, 'TRANSACTIONAL_REQUIRED') ||
    isTransactionalError(error, 'TRANSACTIONAL_NOT_ALLOWED');

  if (existedIn0x) error.name = 'TransactionalError';
};

const runCall = async <T>(
  work: Work<T>,
  options: WrapInTransactionOptions = {},
  callName = work.name,
) => {
  const coreOptions: TransactionOptions = {
    ...toCoreOptions(options),
    dataSource: dataSourceFor(options),
  };

  try {
    return await runTolerating(
      legacyTolerances(),
      () => runInsideCallContext(work),
      coreOptions,
      callName,
    );
  } catch (error) {
    restoreLegacyName(error);

    throw error;
  }
};

export const Transactional = (options?: WrapInTransactionOptions): MethodDecorator =>
  methodDecorator((work, callName) => runCall(work, options, callName));

export const wrapInTransaction = <Fn extends AnyMethod>(
  fn: Fn,
  options?: WrapInTransactionOptions,
): Fn => wrapMethod(fn, (work, callName) => runCall(work, options, callName));

export const runInTransaction = <Fn extends () => unknown>(
  fn: Fn,
  options?: WrapInTransactionOptions,
): ReturnType<Fn> => runCall(fn, options) as ReturnType<Fn>;

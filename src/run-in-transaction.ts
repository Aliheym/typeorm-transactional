import type { DataSource } from 'typeorm';

import { currentScope, runInScope } from './context';
import {
  TransactionNotAllowedError,
  TransactionRequiredError,
  UnexpectedRollbackError,
} from './errors';
import { assertJoinableIsolation } from './isolation';
import type { Propagation, TransactionOptions } from './options';
import {
  assertAnyDataSourceEnabled,
  enlistsImplicitly,
  resolveDataSource,
  soleImplicitDataSource,
} from './registry';
import { type RollbackUnit, rollsBackOn } from './rollback-unit';
import { SavepointLayer } from './savepoint-layer';
import { innermostUnit, innermostUnitOn, type Scope } from './scope';
import { type Outcome, Transaction } from './transaction';
import { assertValidOptions } from './validate-options';

const ignore = () => {};

type Work<T> = () => T | PromiseLike<T>;

interface Call<T> {
  fn: Work<T>;
  options: TransactionOptions;
  outer: Scope | undefined;
  dataSource: DataSource | undefined;
}

type Settled<T> = { succeeded: true; value: T } | { succeeded: false; error: unknown };

type Ending<T> = { failed: false; value: T } | { failed: true; error: unknown };

const settle = async <T>(work: () => Promise<T>): Promise<Settled<T>> => {
  try {
    return { succeeded: true, value: await work() };
  } catch (error) {
    return { succeeded: false, error };
  }
};

const failsTransaction = (error: unknown, options: TransactionOptions, transaction: Transaction) =>
  rollsBackOn(error, options.noRollbackFor ?? transaction.settings.noRollbackFor);

const marksRollbackOnly = (error: unknown, options: TransactionOptions, unit: RollbackUnit) =>
  !options.readOnly && failsTransaction(error, options, unit.transaction);

const markRollbackOnlyIfItFails = (
  error: unknown,
  options: TransactionOptions,
  unit: RollbackUnit,
) => {
  if (marksRollbackOnly(error, options, unit)) unit.markRollbackOnly(error);
};

const endingOf = <T>(result: Settled<T>, unit: RollbackUnit): Ending<T> => {
  if (!result.succeeded) return { failed: true, error: result.error };

  const { rollbackOnly } = unit;
  if (rollbackOnly) return { failed: true, error: new UnexpectedRollbackError(rollbackOnly.cause) };

  return { failed: false, value: result.value };
};

const outcomeAfter = <T>(
  ending: Ending<T>,
  options: TransactionOptions,
  unit: RollbackUnit,
): Outcome => {
  if (!ending.failed) return 'commit';

  if (unit.rollbackOnly) return 'rollback';

  const rollsBack = failsTransaction(ending.error, options, unit.transaction);
  return rollsBack ? 'rollback' : 'commit';
};

const withCause = (error: unknown, cause: unknown) => {
  const canTakeCause = cause !== undefined && error instanceof Error && error.cause === undefined;
  if (canTakeCause) error.cause = cause;

  return error;
};

const assertCanJoin = (options: TransactionOptions, unit: RollbackUnit) => {
  unit.transaction.assertNotFinished();
  assertJoinableIsolation(options.isolationLevel, unit.transaction);
};

const runSuspended = <T>({ fn, outer, dataSource }: Call<T>) =>
  runInScope({ kind: 'suspended', outer, dataSource }, fn);

const runJoined = async <T>(call: Call<T>, unit: RollbackUnit) => {
  const { fn, options, outer, dataSource } = call;
  assertCanJoin(options, unit);

  try {
    return await runInScope({ kind: 'joined', outer, dataSource, unit }, fn);
  } catch (error) {
    markRollbackOnlyIfItFails(error, options, unit);

    throw error;
  }
};

const runNested = async <T>(call: Call<T>, parent: RollbackUnit) => {
  const { fn, options, outer, dataSource } = call;
  assertCanJoin(options, parent);

  const layer = new SavepointLayer(parent.transaction);
  const result = await settle(async () =>
    runInScope({ kind: 'nested', outer, dataSource, layer }, fn),
  );

  const ending = endingOf(result, layer);
  const outcome = outcomeAfter(ending, options, layer);

  if (!ending.failed) {
    await layer.end(outcome);

    return ending.value;
  }

  const endFailure = await layer.end(outcome).catch((error: unknown) => error);

  throw withCause(ending.error, endFailure);
};

const finishAsParticipant = async <T>(
  transaction: Transaction,
  options: TransactionOptions,
  result: Settled<T>,
  participant: RollbackUnit,
) => {
  await transaction.finish('commit');

  if (!result.succeeded) {
    markRollbackOnlyIfItFails(result.error, options, participant);

    throw result.error;
  }

  if (transaction.rollbackOnly) participant.markRollbackOnly(transaction.rollbackOnly.cause);

  return result.value;
};

const commitOrMarkParticipant = async (
  transaction: Transaction,
  failureCause: unknown,
  participant: RollbackUnit | undefined,
) => {
  try {
    await transaction.finish('commit');
  } catch (commitError) {
    participant?.markRollbackOnly(commitError);

    throw withCause(commitError, failureCause);
  }
};

const finishOwnTransaction = async <T>(
  transaction: Transaction,
  options: TransactionOptions,
  result: Settled<T>,
  participant: RollbackUnit | undefined,
) => {
  const ending = endingOf(result, transaction);
  const outcome = outcomeAfter(ending, options, transaction);
  const failureCause = ending.failed ? ending.error : undefined;

  if (outcome === 'commit') await commitOrMarkParticipant(transaction, failureCause, participant);

  if (outcome === 'rollback') await transaction.finish('rollback').catch(ignore);

  if (!ending.failed) return ending.value;

  const rolledBackParticipant = outcome === 'rollback' && participant !== undefined;
  if (rolledBackParticipant) markRollbackOnlyIfItFails(ending.error, options, participant);

  throw ending.error;
};

const runInOwnTransaction = async <T>(call: Call<T>, joinsOuter: boolean) => {
  const { fn, options, outer, dataSource } = call;
  const transaction = new Transaction(options, dataSource);
  const participant = joinsOuter ? innermostUnit(outer) : undefined;
  const scope: Scope = {
    kind: 'transaction',
    outer,
    dataSource,
    transaction,
    prefersOuterTransactions: joinsOuter,
  };

  const result = await settle(async () => runInScope(scope, fn));

  const usedOnlyOuterTransactions = participant !== undefined && !transaction.hasConnections;
  if (usedOnlyOuterTransactions) {
    return finishAsParticipant(transaction, options, result, participant);
  }

  return finishOwnTransaction(transaction, options, result, participant);
};

const activeUnit = (
  outer: Scope | undefined,
  dataSource: DataSource | undefined,
  propagation: Propagation,
) => {
  if (!dataSource) return innermostUnit(outer);

  const joinsUnclaimedOuter = propagation !== 'required' && enlistsImplicitly(dataSource);
  return innermostUnitOn(outer, dataSource, joinsUnclaimedOuter);
};

const resolveOptionalDataSource = (options: TransactionOptions) => {
  if (options.dataSource === undefined) return undefined;

  return resolveDataSource(options.dataSource);
};

const isLive = (unit: RollbackUnit | undefined): unit is RollbackUnit =>
  unit !== undefined && !unit.transaction.isFinished;

const assertIsolationOnTheOnlyDataSource = (options: TransactionOptions, outer: RollbackUnit) => {
  const onlyDataSource = soleImplicitDataSource();
  if (!onlyDataSource) return;

  const { transaction } = outer;
  if (transaction.dataSource === onlyDataSource) {
    assertJoinableIsolation(options.isolationLevel, transaction);
  }
};

const runRequired = <T>(call: Call<T>, active: RollbackUnit | undefined) => {
  const isPlain = call.dataSource === undefined;
  if (active && !isPlain) return runJoined(call, active);

  if (isLive(active)) assertIsolationOnTheOnlyDataSource(call.options, active);

  const outerFinished = active !== undefined && !isLive(active);

  return runInOwnTransaction(call, isPlain && !outerFinished);
};

const runSupports = <T>(call: Call<T>, active: RollbackUnit | undefined) => {
  if (active) return runJoined(call, active);

  return runSuspended(call);
};

const runMandatory = <T>(call: Call<T>, active: RollbackUnit | undefined) => {
  if (!active) throw new TransactionRequiredError();

  return runJoined(call, active);
};

const runNever = <T>(call: Call<T>, active: RollbackUnit | undefined) => {
  if (isLive(active)) throw new TransactionNotAllowedError();

  return runSuspended(call);
};

const runNestedOrOwn = <T>(call: Call<T>, active: RollbackUnit | undefined) => {
  if (active) return runNested(call, active);

  return runInOwnTransaction(call, false);
};

export const runInTransaction = async <T>(
  fn: Work<T>,
  options: TransactionOptions = {},
): Promise<T> => {
  assertAnyDataSourceEnabled();
  assertValidOptions(options);

  const outer = currentScope();
  const dataSource = resolveOptionalDataSource(options);
  const call: Call<T> = { fn, options, outer, dataSource };
  const propagation = options.propagation ?? 'required';
  const active = activeUnit(outer, dataSource, propagation);

  switch (propagation) {
    case 'required':
      return runRequired(call, active);
    case 'supports':
      return runSupports(call, active);
    case 'mandatory':
      return runMandatory(call, active);
    case 'never':
      return runNever(call, active);
    case 'notSupported':
      return runSuspended(call);
    case 'requiresNew':
      return runInOwnTransaction(call, false);
    case 'nested':
      return runNestedOrOwn(call, active);
  }
};

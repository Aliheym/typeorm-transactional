import type { DataSource } from 'typeorm';

import { currentScope, runInScope } from './context';
import {
  TransactionNotAllowedError,
  TransactionRequiredError,
  UnexpectedRollbackError,
} from './errors';
import { type Completion, HookCollection, type HookErrorHandler } from './hook-collection';
import { assertJoinableIsolation } from './isolation';
import type { Propagation, TransactionDefaults, TransactionOptions } from './options';
import {
  assertAnyDataSourceEnabled,
  enlistsImplicitly,
  resolveDataSource,
  soleImplicitDataSource,
} from './registry';
import { type RollbackUnit, rollsBackOn } from './rollback-unit';
import { SavepointLayer } from './savepoint-layer';
import { innermostUnit, innermostUnitOn, type Scope } from './scope';
import { type Outcome, settingsForCall, Transaction } from './transaction';
import { assertValidOptions } from './validate-options';

const ignore = () => {};

type Work<T> = () => T | PromiseLike<T>;

interface Call<T> {
  fn: Work<T>;
  options: TransactionOptions;
  outer: Scope | undefined;
  dataSource: DataSource | undefined;
}

export type Ending<T> = { failed: false; value: T } | { failed: true; error: unknown };

const settle = async <T>(work: () => Promise<T>): Promise<Ending<T>> => {
  try {
    return { failed: false, value: await work() };
  } catch (error) {
    return { failed: true, error };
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

const withRollbackOnly = <T>(result: Ending<T>, unit: RollbackUnit): Ending<T> => {
  if (result.failed) return result;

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

const reportHookError: HookErrorHandler = (error) => {
  console.error('typeorm-transactional: a transaction hook failed', error);
};

const hookErrorHandlerOf = (settings: TransactionDefaults): HookErrorHandler => {
  const handle = settings.onHookError ?? reportHookError;

  return (error) => {
    try {
      handle(error);
    } catch (handlerError) {
      reportHookError(handlerError);
    }
  };
};

const completionOf = (ending: Ending<unknown>): Completion => {
  if (ending.failed) return { status: 'rolledBack', error: ending.error };

  return { status: 'committed' };
};

const runBeforeCommitHooks = async <T>(
  ending: Ending<T>,
  willCommit: boolean,
  scope: Scope,
  hooks: HookCollection,
  unit?: RollbackUnit,
): Promise<Ending<T>> => {
  const hasNothingToRun = !willCommit || hooks.isEmpty;
  if (hasNothingToRun) return ending;

  const beforeCommit = await settle(async () => runInScope(scope, () => hooks.runBeforeCommit()));
  if (!beforeCommit.failed) return ending;

  unit?.markRollbackOnly(beforeCommit.error);

  const committedFailure = ending.failed ? ending.error : undefined;
  return { failed: true, error: withCause(beforeCommit.error, committedFailure) };
};

const runAfterHooksWithoutScope = async (
  hooks: HookCollection,
  completion: Completion,
  settingsOf: () => TransactionDefaults,
) => {
  if (hooks.isEmpty) return;

  const onError = hookErrorHandlerOf(settingsOf());
  await runInScope(undefined, () => hooks.runAfter(completion, onError));
};

const valueOrThrow = <T>(ending: Ending<T>) => {
  if (ending.failed) throw ending.error;

  return ending.value;
};

const runSuspended = async <T>({ fn, options, outer, dataSource }: Call<T>) => {
  const hooks = new HookCollection();
  const scope: Scope = { kind: 'suspended', outer, dataSource, hooks };

  const result = await settle(async () => runInScope(scope, fn));
  const ending = await runBeforeCommitHooks(result, !result.failed, scope, hooks);

  const settingsOf = () => settingsForCall(options, dataSource);
  await runAfterHooksWithoutScope(hooks, completionOf(ending), settingsOf);

  return valueOrThrow(ending);
};

const runInJoinedScope = async <T>(call: Call<T>, unit: RollbackUnit) => {
  const { fn, options, outer, dataSource } = call;

  try {
    return await runInScope({ kind: 'joined', outer, dataSource, unit }, fn);
  } catch (error) {
    markRollbackOnlyIfItFails(error, options, unit);

    throw error;
  }
};

const runJoined = <T>(call: Call<T>, unit: RollbackUnit) => {
  assertCanJoin(call.options, unit);

  return runInJoinedScope(call, unit);
};

const endingAfterLayerEnd = <T>(ending: Ending<T>, layerEnd: Ending<void>): Ending<T> => {
  if (!layerEnd.failed) return ending;

  if (!ending.failed) return layerEnd;

  return { failed: true, error: withCause(ending.error, layerEnd.error) };
};

const runInSavepoint = async <T>(call: Call<T>, parent: RollbackUnit) => {
  const { fn, options, outer, dataSource } = call;
  const layer = new SavepointLayer(parent.transaction);
  const result = await settle(async () =>
    runInScope({ kind: 'nested', outer, dataSource, layer }, fn),
  );

  const ending = withRollbackOnly(result, layer);
  const outcome = outcomeAfter(ending, options, layer);
  const layerEnd = await settle(async () => layer.end(outcome));

  const finalEnding = endingAfterLayerEnd(ending, layerEnd);
  const released = outcome === 'commit' && !layerEnd.failed;

  if (released) parent.hooks.adopt(layer.hooks);
  else parent.hooks.keepSettled(layer.hooks, completionOf(finalEnding));

  return valueOrThrow(finalEnding);
};

const finishAsParticipant = async <T>(
  transaction: Transaction,
  options: TransactionOptions,
  result: Ending<T>,
  participant: RollbackUnit,
) => {
  await transaction.finish('commit');
  participant.hooks.adopt(transaction.hooks);

  if (result.failed) {
    markRollbackOnlyIfItFails(result.error, options, participant);

    throw result.error;
  }

  if (transaction.rollbackOnly) participant.markRollbackOnly(transaction.rollbackOnly.cause);

  return result.value;
};

interface EndedTransaction<T> {
  ending: Ending<T>;
  completion: Completion;
}

const commitOrMarkParticipant = async <T>(
  transaction: Transaction,
  ending: Ending<T>,
  participant: RollbackUnit | undefined,
): Promise<EndedTransaction<T>> => {
  try {
    await transaction.finish('commit');

    return { ending, completion: { status: 'committed' } };
  } catch (commitError) {
    participant?.markRollbackOnly(commitError);

    const failureCause = ending.failed ? ending.error : undefined;
    const error = withCause(commitError, failureCause);
    return { ending: { failed: true, error }, completion: { status: 'rolledBack', error } };
  }
};

const endOwnTransaction = async <T>(
  transaction: Transaction,
  options: TransactionOptions,
  ending: Ending<T>,
  participant: RollbackUnit | undefined,
): Promise<EndedTransaction<T>> => {
  const outcome = outcomeAfter(ending, options, transaction);

  if (outcome === 'commit') return commitOrMarkParticipant(transaction, ending, participant);

  await transaction.finish('rollback').catch(ignore);

  if (participant && ending.failed) markRollbackOnlyIfItFails(ending.error, options, participant);

  return { ending, completion: completionOf(ending) };
};

const finishOwnTransaction = async <T>(
  options: TransactionOptions,
  scope: Scope,
  transaction: Transaction,
  result: Ending<T>,
  participant: RollbackUnit | undefined,
) => {
  const committable = withRollbackOnly(result, transaction);
  const willCommit = outcomeAfter(committable, options, transaction) === 'commit';
  const afterBeforeCommit = await runBeforeCommitHooks(
    committable,
    willCommit,
    scope,
    transaction.hooks,
    transaction,
  );
  const ending = withRollbackOnly(afterBeforeCommit, transaction);

  const ended = await endOwnTransaction(transaction, options, ending, participant);
  const settingsOf = () => transaction.settings;
  await runAfterHooksWithoutScope(transaction.hooks, ended.completion, settingsOf);

  return valueOrThrow(ended.ending);
};

const runInOwnTransaction = async <T>(call: Call<T>, participant?: RollbackUnit) => {
  const { fn, options, outer, dataSource } = call;
  const transaction = new Transaction(options, dataSource);
  const scope: Scope = {
    kind: 'transaction',
    outer,
    dataSource,
    transaction,
    prefersOuterTransactions: participant !== undefined,
  };

  const result = await settle(async () => runInScope(scope, fn));

  const usedOnlyOuterTransactions = participant !== undefined && !transaction.hasConnections;
  if (usedOnlyOuterTransactions) {
    return finishAsParticipant(transaction, options, result, participant);
  }

  return finishOwnTransaction(options, scope, transaction, result, participant);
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
  if (!active) return runInOwnTransaction(call);

  const isNamed = call.dataSource !== undefined;
  if (isNamed) return runJoined(call, active);

  assertIsolationOnTheOnlyDataSource(call.options, active);

  return runInOwnTransaction(call, active);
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
  if (active) throw new TransactionNotAllowedError();

  return runSuspended(call);
};

const runNested = <T>(call: Call<T>, parent: RollbackUnit) => {
  assertCanJoin(call.options, parent);

  return runInSavepoint(call, parent);
};

const runNestedOrOwn = <T>(call: Call<T>, active: RollbackUnit | undefined) => {
  if (active) return runNested(call, active);

  return runInOwnTransaction(call);
};

export const startInTransaction = <T>(fn: Work<T>, options: TransactionOptions): Promise<T> => {
  assertAnyDataSourceEnabled();
  assertValidOptions(options);

  const outer = currentScope();
  const dataSource = resolveOptionalDataSource(options);
  const call: Call<T> = { fn, options, outer, dataSource };
  const propagation = options.propagation ?? 'required';
  const unit = activeUnit(outer, dataSource, propagation);
  const active = isLive(unit) ? unit : undefined;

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
      return runInOwnTransaction(call);
    case 'nested':
      return runNestedOrOwn(call, active);
  }
};

export const runInTransaction = async <T>(
  fn: Work<T>,
  options: TransactionOptions = {},
): Promise<T> => startInTransaction(fn, options);

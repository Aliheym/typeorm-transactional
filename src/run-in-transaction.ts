import { setTimeout as sleep } from 'node:timers/promises';

import type { DataSource } from 'typeorm';

import { afterHooksRunner } from './after-hooks';
import { currentScope, runInScope } from './context';
import { publishRetry } from './diagnostics';
import {
  RollbackRequestedError,
  TransactionNotAllowedError,
  TransactionRequiredError,
  UnexpectedRollbackError,
} from './errors';
import { type Completion, HookCollection } from './hook-collection';
import { assertJoinableIsolation } from './isolation';
import type {
  IsolationLevel,
  Propagation,
  TransactionDefaults,
  TransactionOptions,
} from './options';
import {
  assertAnyDataSourceEnabled,
  enlistsImplicitly,
  isDataSourceFreeTestRun,
  resolveDataSource,
  soleImplicitDataSource,
} from './registry';
import { delayBeforeRetry } from './retry';
import { type RollbackUnit, rollsBackOn } from './rollback-unit';
import { SavepointLayer } from './savepoint-layer';
import { detachFromFinishedScopes, type JoinCheck, liveUnitOn, type Scope } from './scope';
import { holdForFlush } from './testing-mode';
import type { Tolerances } from './tolerances';
import { type Outcome, settingsForCall, Transaction } from './transaction';
import { assertValidOptions } from './validate-options';

const ignore = () => {};

export type Work<T> = () => T | PromiseLike<T>;

interface Call<T> {
  fn: Work<T>;
  name: string | undefined;
  options: TransactionOptions;
  tolerances: Tolerances;
  outer: Scope | undefined;
  dataSource: DataSource | undefined;
}

type CallRules = Pick<Call<unknown>, 'name' | 'options' | 'tolerances'>;

type Ending<T> = { failed: false; value: T } | { failed: true; error: unknown };

interface EndedTransaction<T> {
  ending: Ending<T>;
  completion: Completion;
}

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

const markRollbackOnlyUnlessTolerated = (
  error: unknown,
  { name, tolerances: { caughtFailure } }: CallRules,
  unit: RollbackUnit,
) => {
  if (!caughtFailure) return unit.markRollbackOnly(error, name);

  unit.hooks.addAfter({ phase: 'commit', run: caughtFailure, background: false });
};

const markRollbackOnlyIfItFails = (error: unknown, rules: CallRules, unit: RollbackUnit) => {
  if (!marksRollbackOnly(error, rules.options, unit)) return;

  markRollbackOnlyUnlessTolerated(error, rules, unit);
};

const withRollbackOnly = <T>(result: Ending<T>, unit: RollbackUnit): Ending<T> => {
  const { rollbackOnly } = unit;
  const keepsResult = result.failed || !rollbackOnly || rollbackOnly.requestedByOwner;
  if (keepsResult) return result;

  const { cause, failedCall } = rollbackOnly;
  const reason = cause instanceof RollbackRequestedError ? 'requestedByJoinedCall' : 'failedCall';
  return { failed: true, error: new UnexpectedRollbackError(cause, reason, failedCall) };
};

const outcomeAfter = <T>(
  ending: Ending<T>,
  options: TransactionOptions,
  unit: RollbackUnit,
): Outcome => {
  if (unit.rollbackOnly) return 'rollback';

  if (!ending.failed) return 'commit';

  const rollsBack = failsTransaction(ending.error, options, unit.transaction);
  return rollsBack ? 'rollback' : 'commit';
};

const withCause = (error: unknown, cause: unknown) => {
  const canTakeCause = cause !== undefined && error instanceof Error && error.cause === undefined;
  if (canTakeCause) error.cause = cause;

  return error;
};

const assertIsolationFits = (
  { name, options }: CallRules,
  active: IsolationLevel | undefined,
  tolerate?: () => void,
) => assertJoinableIsolation(options.isolationLevel, active, { callName: name, tolerate });

const assertCanJoin = (rules: CallRules, { transaction }: RollbackUnit, tolerate?: () => void) => {
  transaction.assertNotFinished();
  assertIsolationFits(rules, transaction.isolationLevel, tolerate);
};

const isolationCheckOnJoin = (
  { name, options: { isolationLevel } }: CallRules,
  tolerate?: () => void,
): JoinCheck | undefined => {
  if (!isolationLevel) return undefined;

  const joiningCall = { callName: name, tolerate };

  return (transaction, dataSource) => {
    const active = transaction.isolationLevelOn(dataSource);
    assertJoinableIsolation(isolationLevel, active, joiningCall);
  };
};

const errorOf = (ending: Ending<unknown>) => (ending.failed ? ending.error : undefined);

const rolledBackCompletion = (ending: Ending<unknown>): Completion => ({
  status: 'rolledBack',
  error: errorOf(ending),
});

const completionOf = (ending: Ending<unknown>): Completion => {
  if (ending.failed) return rolledBackCompletion(ending);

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

const runOrHoldAfterHooks = async (
  hooks: HookCollection,
  { ending, completion }: EndedTransaction<unknown>,
  settingsOf: () => TransactionDefaults,
) => {
  if (hooks.isEmpty) return;

  const runAfterHooks = afterHooksRunner({
    hooks,
    settings: settingsOf(),
    failed: ending.failed,
  });
  if (holdForFlush(runAfterHooks)) return;

  await runAfterHooks(completion);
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

  detachFromFinishedScopes(scope);

  const settingsOf = () => settingsForCall(options, dataSource);
  await runOrHoldAfterHooks(hooks, { ending, completion: completionOf(ending) }, settingsOf);

  return valueOrThrow(ending);
};

const runJoined = async <T>(call: Call<T>, unit: RollbackUnit) => {
  const { fn, tolerances, outer, dataSource } = call;
  assertCanJoin(call, unit, tolerances.isolationMismatch);

  const joinCheck = isolationCheckOnJoin(call, tolerances.isolationMismatch);

  try {
    return await runInScope({ kind: 'joined', outer, dataSource, unit, joinCheck }, fn);
  } catch (error) {
    markRollbackOnlyIfItFails(error, call, unit);

    throw error;
  }
};

const endingAfterLayerEnd = <T>(ending: Ending<T>, layerEnd: Ending<void>): Ending<T> => {
  if (!layerEnd.failed) return ending;

  if (!ending.failed) return layerEnd;

  return { failed: true, error: withCause(ending.error, layerEnd.error) };
};

const runNested = async <T>(call: Call<T>, parent: RollbackUnit) => {
  const { fn, options, outer, dataSource } = call;
  assertCanJoin(call, parent);

  const layer = new SavepointLayer(parent.transaction);
  const joinCheck = isolationCheckOnJoin(call);
  const scope: Scope = { kind: 'nested', outer, dataSource, layer, joinCheck };
  const result = await settle(async () => runInScope(scope, fn));

  const ending = withRollbackOnly(result, layer);
  const outcome = outcomeAfter(ending, options, layer);
  const layerEnd = await settle(async () => layer.end(outcome));

  const finalEnding = endingAfterLayerEnd(ending, layerEnd);
  const released = outcome === 'commit' && !layerEnd.failed;

  if (released) parent.hooks.adopt(layer.hooks);
  else parent.hooks.keepSettled(layer.hooks, rolledBackCompletion(finalEnding));

  return valueOrThrow(finalEnding);
};

const finishAsParticipant = async <T>(
  transaction: Transaction,
  rules: CallRules,
  result: Ending<T>,
  participant: RollbackUnit,
) => {
  await transaction.finish('commit');
  participant.hooks.adopt(transaction.hooks);

  if (result.failed) {
    markRollbackOnlyIfItFails(result.error, rules, participant);

    throw result.error;
  }

  const { rollbackOnly } = transaction;
  if (rollbackOnly) participant.markRollbackOnly(rollbackOnly.cause, rollbackOnly.failedCall);

  return result.value;
};

const commitOrMarkParticipant = async <T>(
  transaction: Transaction,
  rules: CallRules,
  ending: Ending<T>,
  participant: RollbackUnit | undefined,
): Promise<EndedTransaction<T>> => {
  try {
    await transaction.finish('commit');

    return { ending, completion: { status: 'committed' } };
  } catch (commitError) {
    if (participant) {
      markRollbackOnlyUnlessTolerated(commitError, rules, participant);
    }

    const error = withCause(commitError, errorOf(ending));
    return { ending: { failed: true, error }, completion: { status: 'rolledBack', error } };
  }
};

const endOwnTransaction = async <T>(
  transaction: Transaction,
  rules: CallRules,
  ending: Ending<T>,
  participant: RollbackUnit | undefined,
): Promise<EndedTransaction<T>> => {
  const outcome = outcomeAfter(ending, rules.options, transaction);

  if (outcome === 'commit') return commitOrMarkParticipant(transaction, rules, ending, participant);

  await transaction.finish('rollback').catch(ignore);

  if (participant && ending.failed) markRollbackOnlyIfItFails(ending.error, rules, participant);

  return { ending, completion: rolledBackCompletion(ending) };
};

const endAfterBeforeCommitHooks = async <T>(
  rules: CallRules,
  scope: Scope,
  transaction: Transaction,
  result: Ending<T>,
  participant?: RollbackUnit,
) => {
  const committable = withRollbackOnly(result, transaction);
  const willCommit = outcomeAfter(committable, rules.options, transaction) === 'commit';
  const afterBeforeCommit = await runBeforeCommitHooks(
    committable,
    willCommit,
    scope,
    transaction.hooks,
    transaction,
  );
  const ending = withRollbackOnly(afterBeforeCommit, transaction);

  return endOwnTransaction(transaction, rules, ending, participant);
};

const runAfterHooksOf = async <T>(transaction: Transaction, ended: EndedTransaction<T>) => {
  const settingsOf = () => transaction.settings;
  await runOrHoldAfterHooks(transaction.hooks, ended, settingsOf);

  return valueOrThrow(ended.ending);
};

const runInNewTransaction = async <T>(call: Call<T>, participant?: RollbackUnit) => {
  const { fn, options, tolerances, outer, dataSource } = call;
  const transaction = new Transaction(options, dataSource, tolerances);
  const scope: Scope = {
    kind: 'transaction',
    outer,
    dataSource,
    transaction,
    prefersOuterTransactions: participant !== undefined,
    joinCheck: isolationCheckOnJoin(call, tolerances.isolationMismatch),
  };

  const result = await settle(async () => runInScope(scope, fn));

  return { transaction, scope, result };
};

const delayBeforeNextAttempt = (
  attempt: number,
  transaction: Transaction,
  { ending, completion }: EndedTransaction<unknown>,
) => {
  const isRolledBackFailure = ending.failed && completion.status === 'rolledBack';
  if (!isRolledBackFailure || transaction.mayHaveCommitted) return undefined;

  const { settings } = transaction;
  const { error } = ending;
  const lostToConflict = transaction.lostToConflictWith(error);
  return delayBeforeRetry({ number: attempt, error, settings, lostToConflict });
};

const runInOwnTransaction = async <T>(call: Call<T>): Promise<T> => {
  for (let attempt = 1; ; attempt += 1) {
    const { transaction, scope, result } = await runInNewTransaction(call);
    const ended = await endAfterBeforeCommitHooks(call, scope, transaction, result);
    detachFromFinishedScopes(scope);

    const delay = delayBeforeNextAttempt(attempt, transaction, ended);
    if (delay === undefined) return runAfterHooksOf(transaction, ended);

    transaction.hooks.discard();
    publishRetry({
      transaction: transaction.details,
      failedAttempt: attempt,
      delay,
      error: errorOf(ended.ending),
    });
    await sleep(delay);
  }
};

const runAsParticipant = async <T>(call: Call<T>, participant: RollbackUnit) => {
  const { transaction, scope, result } = await runInNewTransaction(call, participant);

  const usedOnlyOuterTransactions = !transaction.hasConnections;
  if (usedOnlyOuterTransactions) {
    return finishAsParticipant(transaction, call, result, participant);
  }

  const ended = await endAfterBeforeCommitHooks(call, scope, transaction, result, participant);

  return runAfterHooksOf(transaction, ended);
};

const joinsUnclaimedOuter = (dataSource: DataSource | undefined, propagation: Propagation) =>
  propagation !== 'required' && dataSource !== undefined && enlistsImplicitly(dataSource);

const resolveOptionalDataSource = (options: TransactionOptions) => {
  if (options.dataSource === undefined) return undefined;

  if (isDataSourceFreeTestRun()) return undefined;

  return resolveDataSource(options.dataSource);
};

const assertIsolationOnTheOnlyDataSource = (rules: CallRules, { transaction }: RollbackUnit) => {
  const onlyDataSource = soleImplicitDataSource();
  if (!onlyDataSource) return;

  if (transaction.dataSource === onlyDataSource) {
    assertIsolationFits(rules, transaction.isolationLevel, rules.tolerances.isolationMismatch);
  }
};

const runRequired = <T>(call: Call<T>, active: RollbackUnit | undefined) => {
  if (!active) return runInOwnTransaction(call);

  const isNamed = call.dataSource !== undefined;
  if (isNamed) return runJoined(call, active);

  assertIsolationOnTheOnlyDataSource(call, active);

  return runAsParticipant(call, active);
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

const runNestedOrOwn = <T>(call: Call<T>, active: RollbackUnit | undefined) => {
  if (active) return runNested(call, active);

  return runInOwnTransaction(call);
};

export const runTolerating = async <T>(
  tolerances: Tolerances,
  fn: Work<T>,
  options: TransactionOptions,
  name = fn.name,
): Promise<T> => {
  assertAnyDataSourceEnabled();
  assertValidOptions(options);

  const outer = currentScope();
  const dataSource = resolveOptionalDataSource(options);
  const call: Call<T> = { fn, name: name || undefined, options, tolerances, outer, dataSource };
  const propagation = options.propagation ?? 'required';
  const active = liveUnitOn(outer, dataSource, joinsUnclaimedOuter(dataSource, propagation));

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

export const runNamed = <T>(fn: Work<T>, options: TransactionOptions, name: string): Promise<T> =>
  runTolerating({}, fn, options, name);

export const runInTransaction = <T>(fn: Work<T>, options: TransactionOptions = {}): Promise<T> =>
  runNamed(fn, options, fn.name);

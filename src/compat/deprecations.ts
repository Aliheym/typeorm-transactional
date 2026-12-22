import type { LegacyBehaviour } from './legacy-behaviour';

const emittedCodes = new Set<string>();

const emitOnce = (code: string, message: string) => {
  if (emittedCodes.has(code)) return;

  emittedCodes.add(code);
  process.emitWarning(`typeorm-transactional/compat: ${message}`, {
    type: 'DeprecationWarning',
    code,
  });
};

const howToSwitch = (behaviour: keyof LegacyBehaviour) =>
  `To switch to the 1.0 behaviour, pass { legacy: { ${behaviour}: false } } to initializeTransactionalContext().`;

export const warnClsHookedRemoved = () =>
  emitOnce(
    'TYPEORM_TRANSACTIONAL_DEP001',
    'the cls-hooked storage driver was removed in 1.0, so AsyncLocalStorage is used instead. ' +
      'Remove storageDriver from initializeTransactionalContext().',
  );

export const warnCaughtFailureCommitted = () =>
  emitOnce(
    'TYPEORM_TRANSACTIONAL_DEP003',
    'a call that joined a transaction failed, its error was caught, and the outer call went on to commit. ' +
      'In 1.0 the transaction rolls back and the outer call rejects. ' +
      'Run inner work that may fail with Propagation.NESTED or Propagation.REQUIRES_NEW. ' +
      howToSwitch('commitAfterCaughtFailure'),
  );

export const warnHooksInBackground = () =>
  emitOnce(
    'TYPEORM_TRANSACTIONAL_DEP004',
    'transaction hooks run after the transactional call has resolved. ' +
      'In 1.0 the call waits for them, unless a hook is registered with afterCommit(hook, { background: true }). ' +
      howToSwitch('backgroundHooks'),
  );

export const warnIsolationMismatchIgnored = () =>
  emitOnce(
    'TYPEORM_TRANSACTIONAL_DEP005',
    'a call asked for a stricter isolation level than the transaction it joined, and the level was ignored. ' +
      'In 1.0 the call rejects. ' +
      'Set the level where the transaction starts, or use Propagation.REQUIRES_NEW. ' +
      howToSwitch('ignoreIsolationMismatch'),
  );

export const warnLateWork = () =>
  emitOnce(
    'TYPEORM_TRANSACTIONAL_DEP006',
    'code kept running after its transaction had finished: its queries ran outside the transaction and its hooks were dropped. ' +
      'In 1.0 both are rejected. ' +
      'Await that work inside the transactional call, or start it in its own transaction. ' +
      howToSwitch('allowLateWork'),
  );

export const warnDefaultDataSourceAssumed = () =>
  emitOnce(
    'TYPEORM_TRANSACTIONAL_DEP007',
    "several DataSources are registered, and a call without connectionName used 'default', leaving the others outside its transaction. " +
      'In 1.0 such a call uses the DataSource it queries first, and querying a second one rejects. ' +
      'Pass connectionName for work on the other DataSources. ' +
      howToSwitch('assumeDefaultDataSource'),
  );

export const warnCommitRolledBack = () =>
  process.emitWarning(
    'typeorm-transactional/compat: a statement in this transaction failed and its error was caught, ' +
      'so Postgres rolled the transaction back instead of committing it, ' +
      'yet the transactional call resolves and its commit hooks run. In 1.0 the call rejects. ' +
      'Rethrow the error, or run the statement that may fail with Propagation.NESTED.',
    { code: 'TYPEORM_TRANSACTIONAL_WARN001' },
  );

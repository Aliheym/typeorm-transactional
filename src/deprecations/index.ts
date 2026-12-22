const emittedDeprecationCodes = new Set<string>();

const emitDeprecationWarningOnce = (code: string, message: string) => {
  if (emittedDeprecationCodes.has(code)) return;

  emittedDeprecationCodes.add(code);
  process.emitWarning(message, { type: 'DeprecationWarning', code });
};

export const warnClsHookedDeprecated = () =>
  emitDeprecationWarningOnce(
    'TYPEORM_TRANSACTIONAL_DEP001',
    'typeorm-transactional: the cls-hooked storage driver is deprecated and will be removed in 1.0. ' +
      'It is also the default when no storageDriver is set. ' +
      'Pass { storageDriver: StorageDriver.ASYNC_LOCAL_STORAGE } (or StorageDriver.AUTO) to initializeTransactionalContext().',
  );

export const warnNestedPropagationChanging = () =>
  emitDeprecationWarningOnce(
    'TYPEORM_TRANSACTIONAL_DEP002',
    'typeorm-transactional: Propagation.NESTED currently opens a new, independent transaction, like REQUIRES_NEW. ' +
      'In 1.0 it will use a savepoint inside the current transaction instead. ' +
      'Use Propagation.REQUIRES_NEW to keep the current behaviour.',
  );

export const warnCaughtInnerFailureWillRollBack = () =>
  emitDeprecationWarningOnce(
    'TYPEORM_TRANSACTIONAL_DEP003',
    'typeorm-transactional: a transactional call that joined the current transaction failed, ' +
      'the error was caught, and the transaction still committed. ' +
      'In 1.0 such a failure marks the transaction rollback-only: it will roll back and the outer call will reject. ' +
      'Use Propagation.REQUIRES_NEW for inner work that may fail without affecting the outer transaction.',
  );

export const warnHooksWillBeAwaited = () =>
  emitDeprecationWarningOnce(
    'TYPEORM_TRANSACTIONAL_DEP004',
    'typeorm-transactional: transaction hooks currently run after the transactional call has resolved, ' +
      'and async hooks are not awaited. ' +
      'In 1.0 the call will wait for its hooks to finish before resolving, with an option to keep them in the background.',
  );

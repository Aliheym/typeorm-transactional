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

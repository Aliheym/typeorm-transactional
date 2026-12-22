export const warnCommitWillRollBack = () =>
  process.emitWarning(
    'typeorm-transactional: a statement in this transaction failed and its error was caught, ' +
      'so Postgres aborted the transaction. The commit will be rolled back by the database, ' +
      'yet the transactional call resolves and its commit hooks run. In 1.0 the call will reject. ' +
      'Rethrow the error, or run the statement that may fail with Propagation.REQUIRES_NEW.',
    { code: 'TYPEORM_TRANSACTIONAL_WARN001' },
  );

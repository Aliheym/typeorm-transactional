import { initializeTransactionalContext } from 'typeorm-transactional/compat';

// #region example
initializeTransactionalContext({
  legacy: { commitAfterCaughtFailure: false },
});
// #endregion example

import { enableTransactional } from 'typeorm-transactional';

import { dataSource } from '../shop';

const logger = console;

// #region example
enableTransactional(dataSource, {
  onHookError: (error) => logger.error('A hook failed', error),
});
// #endregion example

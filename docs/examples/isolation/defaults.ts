import { enableTransactional } from 'typeorm-transactional';

import { dataSource } from '../shop';

// #region example
enableTransactional(dataSource, { isolationLevel: 'repeatableRead' });
// #endregion example

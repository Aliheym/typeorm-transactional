import { enableTransactional } from 'typeorm-transactional';

import { reporting } from './data-sources';

// #region example
enableTransactional(reporting, {
  name: 'reporting',
  implicit: false,
});
// #endregion example

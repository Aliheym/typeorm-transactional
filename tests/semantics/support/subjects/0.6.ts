import * as releasedApi from 'typeorm-transactional-0.6';

import { subjectOver0xApi } from './0.x-api';

releasedApi.initializeTransactionalContext({
  storageDriver: (process.env.TEST_STORAGE_DRIVER ??
    'ASYNC_LOCAL_STORAGE') as releasedApi.StorageDriver,
});

export const subject = subjectOver0xApi('0.6', releasedApi);

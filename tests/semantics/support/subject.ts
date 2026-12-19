import { initializeTransactionalContext, type StorageDriver } from 'typeorm-transactional-0.6';

export * from 'typeorm-transactional-0.6';

const storageDriver = (process.env.TEST_STORAGE_DRIVER ?? 'ASYNC_LOCAL_STORAGE') as StorageDriver;

initializeTransactionalContext({ storageDriver });

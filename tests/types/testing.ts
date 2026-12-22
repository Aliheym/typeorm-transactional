import {
  disableTransactionalTesting,
  enableTransactionalTesting,
  type TransactionalTesting,
} from 'typeorm-transactional/testing';

const testing: TransactionalTesting = enableTransactionalTesting({ hooks: 'manual' });

export const flushed: Promise<void> = testing.flushRollbackHooks(new Error('declined'));

disableTransactionalTesting();

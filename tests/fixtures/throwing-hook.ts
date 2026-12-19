import type { DataSource, EntityManager } from 'typeorm';
import {
  addTransactionalDataSource,
  initializeTransactionalContext,
  runInTransaction,
  runOnTransactionCommit,
  runOnTransactionComplete,
  runOnTransactionRollback,
  StorageDriver,
} from '../../src';

const outcome = process.argv[3] as 'commit' | 'rollback';
const hookError = new Error('hook failed');
const transactionError = new Error('transaction failed');
const events: string[] = [];

const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error));

process.on('uncaughtException', (error) => events.push(`uncaught: ${describeError(error)}`));

initializeTransactionalContext({
  storageDriver: StorageDriver[process.env.TEST_STORAGE_DRIVER as keyof typeof StorageDriver],
});
addTransactionalDataSource({
  dataSource: {
    transaction: (run: (entityManager: EntityManager) => unknown) => run({} as EntityManager),
  } as unknown as DataSource,
  patch: false,
});

const registerHooks = outcome === 'commit' ? runOnTransactionCommit : runOnTransactionRollback;

runInTransaction(async () => {
  registerHooks(() => {
    events.push(`${outcome} hook 1`);
    throw hookError;
  });
  registerHooks(() => events.push(`${outcome} hook 2`));
  runOnTransactionComplete((error) => events.push(`complete: ${describeError(error)}`));

  if (outcome === 'rollback') throw transactionError;
})
  .catch((error: unknown) => events.push(`rejected: ${describeError(error)}`))
  .finally(() => setTimeout(() => process.stdout.write(JSON.stringify(events)), 10));

import type { DataSource } from 'typeorm';
import {
  addTransactionalDataSource,
  IsolationLevel,
  initializeTransactionalContext,
  Propagation,
  runInTransaction,
  runOnTransactionCommit,
  StorageDriver,
  Transactional,
  wrapInTransaction,
} from 'typeorm-transactional/compat';

export const setUp = (dataSource: DataSource): DataSource => {
  initializeTransactionalContext({ storageDriver: StorageDriver.AUTO });

  return addTransactionalDataSource({ name: 'analytics', dataSource });
};

export class Orders {
  @Transactional({
    connectionName: 'analytics',
    propagation: Propagation.REQUIRES_NEW,
    isolationLevel: IsolationLevel.SERIALIZABLE,
  })
  async place(item: string) {
    runOnTransactionCommit(() => {});

    return item;
  }
}

export const result: Promise<number> = runInTransaction(async () => 1);

const rename = async (id: number, name: string) => ({ id, name });
export const renameInTransaction: typeof rename = wrapInTransaction(rename);

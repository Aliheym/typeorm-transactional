import {
  addTransactionalDataSource,
  initializeTransactionalContext,
  Propagation,
  runInTransaction,
  runOnTransactionCommit,
} from 'typeorm-transactional/compat';

import { sendEmail } from '../hooks/orders';
import { attempts, dataSource, orders } from '../shop';

// #region example
initializeTransactionalContext();
addTransactionalDataSource(dataSource);

export async function placeOrder(item: string) {
  await runInTransaction(async () => {
    await logAttempt(item);
    await orders.save({ item });
    runOnTransactionCommit(() =>
      sendEmail(`Your ${item} is on its way!`),
    );
  });
}

async function logAttempt(item: string) {
  await runInTransaction(() => attempts.save({ item }), {
    propagation: Propagation.REQUIRES_NEW,
  });
}
// #endregion example

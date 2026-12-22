import {
  afterCommit,
  enableTransactional,
  runInTransaction,
} from 'typeorm-transactional';

import { sendEmail } from '../hooks/orders';
import { attempts, dataSource, orders } from '../shop';

// #region example
enableTransactional(dataSource);

export async function placeOrder(item: string) {
  await runInTransaction(async () => {
    await logAttempt(item);
    await orders.save({ item });
    afterCommit(() => sendEmail(`Your ${item} is on its way!`));
  });
}

async function logAttempt(item: string) {
  await runInTransaction(() => attempts.save({ item }), {
    propagation: 'requiresNew',
  });
}
// #endregion example

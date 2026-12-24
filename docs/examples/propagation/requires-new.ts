import { runInTransaction } from 'typeorm-transactional';

import { attempts, chargeCard, orders } from '../shop';

// #region log-attempt
async function logAttempt(item: string) {
  await runInTransaction(
    async () => {
      await attempts.save({ item });
    },
    { propagation: 'requiresNew' },
  );
}
// #endregion log-attempt

// #region place-order
export async function placeOrder(item: string, price: number) {
  await runInTransaction(async () => {
    await logAttempt(item);

    const order = await orders.save({ item });
    await chargeCard(order.id, price);
  });
}
// #endregion place-order

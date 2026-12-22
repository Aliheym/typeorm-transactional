import { runInTransaction } from 'typeorm-transactional';

import { orders, payments } from '../shop';

// #region example
export async function placeOrder(item: string, price: number) {
  await runInTransaction(async () => {
    const order = await orders.save({ item });
    await chargeCard(order.id, price);
  });
}

export async function chargeCard(orderId: number, price: number) {
  await runInTransaction(async () => {
    if (price > 1000) throw new Error('Card declined');

    await payments.save({ orderId, amount: price });
  });
}
// #endregion example

import { runInTransaction } from 'typeorm-transactional';

import { gifts, orders } from '../shop';

// #region example
async function addGift(orderId: number) {
  await runInTransaction(async () => {
    await gifts.save({ orderId });

    throw new Error('We ran out of gifts');
  });
}

export async function placeOrder(item: string) {
  await runInTransaction(async () => {
    const order = await orders.save({ item });

    try {
      await addGift(order.id);
    } catch {
      console.log('Never mind the gift');
    }
  });
}
// #endregion example

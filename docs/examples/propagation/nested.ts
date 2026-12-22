import { runInTransaction } from 'typeorm-transactional';

import { chargeCard, gifts, orders } from '../shop';

// #region add-gift
async function addGift(orderId: number) {
  await runInTransaction(
    async () => {
      await gifts.save({ orderId });

      throw new Error('We ran out of gifts');
    },
    { propagation: 'nested' },
  );
}
// #endregion add-gift

// #region place-order
export async function placeOrder(item: string, price: number) {
  await runInTransaction(async () => {
    const order = await orders.save({ item });
    await chargeCard(order.id, price);

    try {
      await addGift(order.id);
    } catch (error) {
      console.log(String(error));
    }
  });
}
// #endregion place-order

import { runInTransaction } from 'typeorm-transactional';

import { dataSource } from '../getting-started/data-source';
import { Order } from '../getting-started/entities';
import { chargeCard } from '../getting-started/orders';

const orders = dataSource.getRepository(Order);

// #region example
export async function placeOrder(item: string, price: number) {
  await runInTransaction(async () => {
    const order = await orders.save({ item });
    await chargeCard(order.id, price);
  });
}
// #endregion example

import type { EntityManager } from 'typeorm';

import { dataSource } from '../getting-started/data-source';
import { Order, Payment } from '../getting-started/entities';

// #region place-order
export async function placeOrder(item: string, price: number) {
  await dataSource.transaction(async (manager) => {
    const order = await manager.save(Order, { item });
    await chargeCard(manager, order.id, price);
  });
}
// #endregion place-order

// #region charge-card
async function chargeCard(
  manager: EntityManager,
  orderId: number,
  price: number,
) {
  if (price > 1000) throw new Error('Card declined');

  await manager.save(Payment, { orderId, amount: price });
}
// #endregion charge-card

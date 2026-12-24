import { runInTransaction } from 'typeorm-transactional';

import { dataSource } from './data-source';
import { Order, Payment } from './entities';

const orders = dataSource.getRepository(Order);
const payments = dataSource.getRepository(Payment);

export async function placeOrder(item: string, price: number) {
  await runInTransaction(async () => {
    const order = await orders.save({ item });
    await chargeCard(order.id, price);
  });
}

export async function chargeCard(orderId: number, price: number) {
  if (price > 1000) throw new Error('Card declined');

  await payments.save({ orderId, amount: price });
}

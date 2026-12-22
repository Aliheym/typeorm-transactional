import { dataSource } from '../getting-started/data-source';
import { Order, Payment } from '../getting-started/entities';

const orders = dataSource.getRepository(Order);
const payments = dataSource.getRepository(Payment);

// #region place-order
export async function placeOrder(item: string, price: number) {
  const order = await orders.save({ item });
  await chargeCard(order.id, price);
}
// #endregion place-order

// #region charge-card
async function chargeCard(orderId: number, price: number) {
  if (price > 1000) throw new Error('Card declined');

  await payments.save({ orderId, amount: price });
}
// #endregion charge-card

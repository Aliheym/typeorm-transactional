import type { Repository } from 'typeorm';
import { Transactional } from 'typeorm-transactional';

import type { Order } from './entities';
import { chargeCard } from './orders';

// #region example
export class OrdersService {
  constructor(private readonly orders: Repository<Order>) {}

  @Transactional()
  async placeOrder(item: string, price: number) {
    const order = await this.orders.save({ item });
    await chargeCard(order.id, price);
  }
}
// #endregion example

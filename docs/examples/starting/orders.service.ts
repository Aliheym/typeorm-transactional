import type { Repository } from 'typeorm';
import {
  SkipTransactional,
  Transactional,
} from 'typeorm-transactional';

import type { Order } from '../getting-started/entities';
import { chargeCard } from '../shop';

// #region method
export class OrdersService {
  constructor(private readonly orders: Repository<Order>) {}

  @Transactional()
  async placeOrder(item: string, price: number) {
    const order = await this.orders.save({ item });
    await chargeCard(order.id, price);
  }

  async findOrders() {
    return this.orders.find();
  }
}
// #endregion method

// #region class
@Transactional()
export class BasketService {
  constructor(private readonly orders: Repository<Order>) {}

  async placeOrder(item: string, price: number) {
    const order = await this.orders.save({ item });
    await chargeCard(order.id, price);
  }

  async cancelOrder(id: number) {
    await this.orders.delete(id);
  }

  @SkipTransactional()
  async findOrders() {
    return this.orders.find();
  }
}
// #endregion class

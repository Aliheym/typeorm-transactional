import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Transactional } from 'typeorm-transactional';

import { Order } from '../getting-started/entities';
import { PaymentsService } from './payments.service';

// #region example
@Injectable()
export class OrdersService {
  constructor(
    @InjectRepository(Order)
    private readonly orders: Repository<Order>,
    private readonly payments: PaymentsService,
  ) {}

  @Transactional()
  async placeOrder(item: string, price: number) {
    const order = await this.orders.save({ item });
    await this.payments.chargeCard(order.id, price);
  }
}
// #endregion example

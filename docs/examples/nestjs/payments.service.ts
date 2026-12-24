import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Payment } from '../getting-started/entities';

// #region example
@Injectable()
export class PaymentsService {
  constructor(
    @InjectRepository(Payment)
    private readonly payments: Repository<Payment>,
  ) {}

  async chargeCard(orderId: number, price: number) {
    if (price > 1000) throw new Error('Card declined');

    await this.payments.save({ orderId, amount: price });
  }
}
// #endregion example

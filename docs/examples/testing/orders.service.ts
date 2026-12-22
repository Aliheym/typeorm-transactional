import type { Repository } from 'typeorm';
import { afterCommit, Transactional } from 'typeorm-transactional';

import type { Order } from '../getting-started/entities';

type SendEmail = (text: string) => Promise<void>;

// #region example
export class OrdersService {
  constructor(
    private readonly orders: Pick<Repository<Order>, 'save'>,
    private readonly sendEmail: SendEmail,
  ) {}

  @Transactional()
  async placeOrder(item: string) {
    await this.orders.save({ item });
    afterCommit(() => this.sendEmail(`Your ${item} is on its way!`));
  }
}
// #endregion example

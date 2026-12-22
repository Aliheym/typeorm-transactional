import { Transactional } from 'typeorm-transactional';

import { orders, payments } from '../shop';

export class Reports {
  // #region report
  @Transactional({ isolationLevel: 'repeatableRead', readOnly: true })
  async dailyReport() {
    const orderCount = await orders.count();
    const paymentCount = await payments.count();

    return { orderCount, paymentCount };
  }
  // #endregion report
}

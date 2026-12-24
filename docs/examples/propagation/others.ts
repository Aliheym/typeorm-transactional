import { Transactional } from 'typeorm-transactional';

import { orders, payments, products } from '../shop';

export class Shop {
  // #region mandatory
  @Transactional({ propagation: 'mandatory' })
  async chargeCard(orderId: number, price: number) {
    await payments.save({ orderId, amount: price });
  }
  // #endregion mandatory

  // #region never
  @Transactional({ propagation: 'never' })
  async importProducts(names: string[]) {
    for (const name of names) {
      await products.save({ name, stock: 10 });
    }
  }
  // #endregion never

  // #region supports
  @Transactional({ propagation: 'supports' })
  async countOrders() {
    return orders.count();
  }
  // #endregion supports

  // #region not-supported
  @Transactional({ propagation: 'notSupported' })
  async findCatalog() {
    return products.find();
  }
  // #endregion not-supported
}

import {
  afterCommit,
  runInTransaction,
  Transactional,
} from 'typeorm-transactional';

import { chargeCard, orders } from '../shop';
import { sales } from './data-sources';

// #region mixed
export async function placeOrderInBoth(item: string) {
  await runInTransaction(async () => {
    await orders.save({ item });
    await sales.save({ item });
  });
}
// #endregion mixed

// #region named
export async function recordSale(item: string) {
  await runInTransaction(
    async () => {
      await sales.save({ item });
    },
    { dataSource: 'reporting' },
  );
}
// #endregion named

// #region after-commit
export async function placeOrder(item: string, price: number) {
  await runInTransaction(async () => {
    const order = await orders.save({ item });
    afterCommit(() => recordSale(item));
    await chargeCard(order.id, price);
  });
}
// #endregion after-commit

export class SalesService {
  // #region decorator
  @Transactional('reporting')
  async recordSale(item: string) {
    await sales.save({ item });
  }
  // #endregion decorator
}

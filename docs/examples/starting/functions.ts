import {
  currentTransaction,
  runInTransaction,
  wrapInTransaction,
} from 'typeorm-transactional';

import { chargeCard, orders } from '../shop';

// #region run
export async function placeOrder(item: string, price: number) {
  const order = await runInTransaction(async () => {
    const saved = await orders.save({ item });
    await chargeCard(saved.id, price);

    return saved;
  });

  console.log(`Order ${order.id} is on its way`);
}
// #endregion run

// #region wrap
async function saveOrder(item: string, price: number) {
  const order = await orders.save({ item });
  await chargeCard(order.id, price);
}

export const saveOrderSafely = wrapInTransaction(saveOrder);
// #endregion wrap

// #region manager
export async function renameOrder(id: number, item: string) {
  await runInTransaction(async () => {
    const manager = currentTransaction()?.manager;

    await manager?.query(
      'UPDATE "order" SET item = $1 WHERE id = $2',
      [item, id],
    );
  });
}
// #endregion manager

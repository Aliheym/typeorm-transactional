import { wrapInTransaction } from 'typeorm-transactional';

import { orders } from '../shop';

export class NumberTaken extends Error {}

async function saveOrder(item: string) {
  await orders.save({ item });
}

// #region example
export const placeOrder = wrapInTransaction(saveOrder, {
  retry: { attempts: 3, on: (error) => error instanceof NumberTaken },
});
// #endregion example

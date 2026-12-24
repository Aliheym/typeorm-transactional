import {
  currentTransaction,
  isTransactionalError,
  runInTransaction,
} from 'typeorm-transactional';

import { orders } from '../shop';
import { placeOrder as placeOrderWithGift } from './caught';

// #region no-rollback-for
export class CardDeclined extends Error {}

export async function placeOrder(item: string) {
  await runInTransaction(
    async () => {
      await orders.save({ item });

      throw new CardDeclined('Please try another card');
    },
    { noRollbackFor: [CardDeclined] },
  );
}
// #endregion no-rollback-for

// #region preview
export async function previewOrder(item: string) {
  return runInTransaction(async () => {
    const order = await orders.save({ item });
    currentTransaction()?.setRollbackOnly();

    return order;
  });
}
// #endregion preview

// #region guard
const ROLLED_BACK = 'TRANSACTIONAL_UNEXPECTED_ROLLBACK';

export async function placeOrderOrExplain(item: string) {
  try {
    await placeOrderWithGift(item);
  } catch (error) {
    if (!isTransactionalError(error, ROLLED_BACK)) throw error;

    console.log('Rolled back because of:', String(error.cause));
  }
}
// #endregion guard

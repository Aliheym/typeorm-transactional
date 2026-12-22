import {
  afterCommit,
  afterCompletion,
  afterRollback,
  beforeCommit,
  runInTransaction,
} from 'typeorm-transactional';

import { chargeCard, orders } from '../shop';

export async function sendEmail(text: string) {
  console.log(`Email: ${text}`);
}

// #region too-early
export async function placeTooEarly(item: string, price: number) {
  await runInTransaction(async () => {
    const order = await orders.save({ item });
    await sendEmail(`Your ${item} is on its way!`);
    await chargeCard(order.id, price);
  });
}
// #endregion too-early

// #region after-commit
export async function placeOrder(item: string, price: number) {
  await runInTransaction(async () => {
    const order = await orders.save({ item });
    afterCommit(() => sendEmail(`Your ${item} is on its way!`));
    await chargeCard(order.id, price);
  });
}
// #endregion after-commit

// #region all
export async function placeOrderLoudly(item: string, price: number) {
  await runInTransaction(async () => {
    beforeCommit(() => console.log('About to commit'));
    afterCommit(() => console.log('Committed'));
    afterRollback((error) =>
      console.log('Rolled back:', String(error)),
    );
    afterCompletion(({ status }) => console.log('Finished:', status));

    const order = await orders.save({ item });
    await chargeCard(order.id, price);
  });
}
// #endregion all

// #region background
export async function placeOrderQuickly(item: string) {
  await runInTransaction(async () => {
    await orders.save({ item });
    afterCommit(() => sendEmail(`Your ${item} is on its way!`), {
      background: true,
    });
  });
}
// #endregion background

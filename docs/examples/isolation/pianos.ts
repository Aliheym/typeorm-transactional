import { wrapInTransaction } from 'typeorm-transactional';

import { orders, products } from '../shop';

// #region sell
async function sellOne(name: string) {
  const product = await products.findOneByOrFail({ name });
  if (product.stock === 0) throw new Error('Sold out');

  await orders.save({ item: name });
  await products.update(product.id, { stock: product.stock - 1 });
}

export const sell = wrapInTransaction(sellOne);
// #endregion sell

// #region serializable
export const sellSafely = wrapInTransaction(sellOne, {
  isolationLevel: 'serializable',
});
// #endregion serializable

// #region retry
export const sellWithRetry = wrapInTransaction(sellOne, {
  isolationLevel: 'serializable',
  retry: 3,
});
// #endregion retry

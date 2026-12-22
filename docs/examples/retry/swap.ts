import { wrapInTransaction } from 'typeorm-transactional';

import { products } from '../shop';

// #region swap
async function swapOne(returned: string, wanted: string) {
  await products.increment({ name: returned }, 'stock', 1);
  await products.decrement({ name: wanted }, 'stock', 1);
}

export const swap = wrapInTransaction(swapOne);
// #endregion swap

// #region retry
export const swapWithRetry = wrapInTransaction(swapOne, { retry: 3 });
// #endregion retry

// #region options
export const swapPatiently = wrapInTransaction(swapOne, {
  retry: { attempts: 5, delay: (attempt) => attempt * 100 },
});
// #endregion options

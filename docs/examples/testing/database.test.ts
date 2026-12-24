import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import { placeOrder } from '../hooks/orders';
import { dataSource, orders } from '../shop';

// #region example
beforeAll(() => dataSource.initialize());
beforeEach(() => orders.clear());
afterAll(() => dataSource.destroy());

it('keeps no order when the card is declined', async () => {
  const outcome = placeOrder('Piano', 5000);

  await expect(outcome).rejects.toThrow('Card declined');
  expect(await orders.count()).toBe(0);
});
// #endregion example

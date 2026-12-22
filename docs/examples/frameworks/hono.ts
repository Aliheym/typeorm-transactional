import { Hono } from 'hono';

import { placeOrder } from '../getting-started/orders';

// #region example
export const app = new Hono();

type NewOrder = { item: string; price: number };

app.post('/orders', async (context) => {
  const { item, price } = await context.req.json<NewOrder>();
  await placeOrder(item, price);

  return context.json({ item }, 201);
});
// #endregion example

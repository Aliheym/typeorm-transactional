import express from 'express';

import { placeOrder } from '../getting-started/orders';

// #region example
export const app = express();
app.use(express.json());

app.post('/orders', async (request, response) => {
  const { item, price } = request.body;
  await placeOrder(item, price);

  response.status(201).json({ item });
});
// #endregion example

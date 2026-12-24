import fastify from 'fastify';

import { placeOrder } from '../getting-started/orders';

// #region example
export const app = fastify();

type NewOrder = { Body: { item: string; price: number } };

app.post<NewOrder>('/orders', async (request, reply) => {
  const { item, price } = request.body;
  await placeOrder(item, price);

  return reply.code(201).send({ item });
});
// #endregion example

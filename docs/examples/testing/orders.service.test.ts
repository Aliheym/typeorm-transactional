// #region example
import {
  disableTransactionalTesting,
  enableTransactionalTesting,
} from 'typeorm-transactional/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { OrdersService } from './orders.service';

beforeAll(() => {
  enableTransactionalTesting();
});

afterAll(() => disableTransactionalTesting());

it('sends an email', async () => {
  const orders = { save: vi.fn() };
  const sendEmail = vi.fn();
  const service = new OrdersService(orders, sendEmail);

  await service.placeOrder('Keyboard');

  expect(orders.save).toHaveBeenCalledWith({ item: 'Keyboard' });
  expect(sendEmail).toHaveBeenCalled();
});
// #endregion example

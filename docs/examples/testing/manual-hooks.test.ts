import { enableTransactionalTesting } from 'typeorm-transactional/testing';
import { expect, it, vi } from 'vitest';

import { OrdersService } from './orders.service';

// #region example
it('sends the email only after the commit', async () => {
  const testing = enableTransactionalTesting({ hooks: 'manual' });
  const sendEmail = vi.fn();
  const service = new OrdersService({ save: vi.fn() }, sendEmail);

  await service.placeOrder('Keyboard');
  expect(sendEmail).not.toHaveBeenCalled();

  await testing.flushCommitHooks();
  expect(sendEmail).toHaveBeenCalled();
});
// #endregion example

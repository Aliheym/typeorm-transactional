import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { runInTransaction } from '../../src/run-in-transaction';
import { disableTransactionalTesting, enableTransactionalTesting } from '../../src/testing';
import { Transactional } from '../../src/transactional';
import { wrapInTransaction } from '../../src/wrap-in-transaction';

const fail = async () => {
  throw new Error('failed');
};

class Orders {
  async reserve() {
    await fail();
  }

  static async import() {
    await fail();
  }
}

const decorate = (target: object, key: string) => {
  const descriptor = Object.getOwnPropertyDescriptor(target, key) as PropertyDescriptor;
  Transactional()(target, key, descriptor);
  Object.defineProperty(target, key, descriptor);
};

decorate(Orders.prototype, 'reserve');
decorate(Orders, 'import');

const reserveStock = async () => fail();
const reserveInTransaction = wrapInTransaction(reserveStock);

const rejectionAfterCatching = (inner: () => Promise<unknown>) =>
  runInTransaction(async () => {
    await inner().catch(() => undefined);
  }).catch((error: unknown) => error);

describe('the call named by UnexpectedRollbackError', () => {
  beforeEach(() => {
    enableTransactionalTesting();
  });

  afterEach(() => disableTransactionalTesting());

  it.each([
    { inner: () => new Orders().reserve(), name: 'Orders.reserve' },
    { inner: () => Orders.import(), name: 'Orders.import' },
    { inner: () => reserveInTransaction(), name: 'reserveStock' },
    { inner: () => ({ reserveInTransaction }).reserveInTransaction(), name: 'reserveStock' },
    { inner: () => runInTransaction(reserveStock), name: 'reserveStock' },
  ])('$name', async ({ inner, name }) => {
    const error = await rejectionAfterCatching(inner);

    expect(error).toMatchObject({ failedCall: name });
    expect((error as Error).message).toContain(`${name}() inside it failed`);
  });

  it('names the call that failed first when several calls let the error through', async () => {
    const error = await rejectionAfterCatching(() =>
      runInTransaction(async function placeOrder() {
        await new Orders().reserve();
      }),
    );

    expect(error).toMatchObject({ failedCall: 'Orders.reserve' });
  });

  it('is left out for an anonymous function', async () => {
    const error = await rejectionAfterCatching(() => runInTransaction(() => fail()));

    expect(error).toMatchObject({ failedCall: undefined });
    expect((error as Error).message).toContain('a transactional call inside it failed');
  });
});

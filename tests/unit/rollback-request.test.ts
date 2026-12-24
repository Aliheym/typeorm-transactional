import { afterEach, beforeEach, expect, it } from 'vitest';

import { currentTransaction } from '../../src/current-transaction';
import { RollbackRequestedError, UnexpectedRollbackError } from '../../src/errors';
import { runInTransaction } from '../../src/run-in-transaction';
import { disableTransactionalTesting, enableTransactionalTesting } from '../../src/testing';

beforeEach(() => {
  enableTransactionalTesting();
});

afterEach(() => disableTransactionalTesting());

it('setRollbackOnly() by a joined call is reported as a request, not as a failed call', async () => {
  const outcome = runInTransaction(() =>
    runInTransaction(async () => currentTransaction()?.setRollbackOnly()),
  );

  const error = await outcome.catch((rejection: unknown) => rejection);

  expect(error).toBeInstanceOf(UnexpectedRollbackError);
  const { cause, message } = error as UnexpectedRollbackError;
  expect(cause).toBeInstanceOf(RollbackRequestedError);
  expect(message).toContain('a call that joined it used currentTransaction().setRollbackOnly()');
  expect(message).not.toContain('failed');
});

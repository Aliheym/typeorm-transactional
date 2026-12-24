import { expect } from 'vitest';

import type { Ledger } from './ledger';
import { type Propagation, subject, type TransactionOptions } from './subject';

export class Abort extends Error {}

export const swallow = (promise: Promise<unknown>) => promise.catch(() => undefined);

export const swallowAbort = (outcome: Promise<unknown>) =>
  outcome.catch((error: unknown) => {
    if (!(error instanceof Abort)) throw error;
  });

export const runWith = (propagation: Propagation, body: () => Promise<unknown>) =>
  subject.runInTransaction(body, { propagation });

export const writeWith = (ledger: Ledger, propagation: Propagation, label: string) =>
  runWith(propagation, () => ledger.write(label));

export const writeThenFailWith = (ledger: Ledger, propagation: Propagation, label: string) =>
  runWith(propagation, async () => {
    await ledger.write(label);
    throw new Abort();
  });

export const expectToAbort = async (body: () => Promise<unknown>, options?: TransactionOptions) => {
  const outcome = subject.runInTransaction(async () => {
    await body();
    throw new Abort();
  }, options);

  await expect(outcome).rejects.toBeInstanceOf(Abort);
};

export const expectTransactionalError = async (outcome: Promise<unknown>, name?: string) => {
  const error = await outcome.then(
    () => expect.unreachable('expected a TransactionalError'),
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(subject.TransactionalError);
  if (name) expect(error).toMatchObject({ name });
  return error as Error;
};

export const expectUnexpectedRollback = async (outcome: Promise<unknown>, cause?: unknown) => {
  const error = await expectTransactionalError(outcome, 'UnexpectedRollbackError');
  if (cause !== undefined) expect(error.cause).toBe(cause);
};

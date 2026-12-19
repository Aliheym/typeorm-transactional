import { expect } from 'vitest';

import type { Ledger } from './ledger';
import { type Propagation, runInTransaction, type WrapInTransactionOptions } from './subject';

export class Abort extends Error {}

export const swallow = (promise: Promise<unknown>) => promise.catch(() => undefined);

export const failWithDatabaseError = (ledger: Ledger) => ledger.dataSource.query('SELECT 1 / 0');

export const runWith = (propagation: Propagation, body: () => Promise<unknown>) =>
  runInTransaction(body, { propagation });

export const writeWith = (ledger: Ledger, propagation: Propagation, label: string) =>
  runWith(propagation, () => ledger.write(label));

export const writeThenFailWith = (ledger: Ledger, propagation: Propagation, label: string) =>
  runWith(propagation, async () => {
    await ledger.write(label);
    throw new Abort();
  });

export const expectToAbort = async (
  body: () => Promise<unknown>,
  options?: WrapInTransactionOptions,
) => {
  const outcome = runInTransaction(async () => {
    await body();
    throw new Abort();
  }, options);

  await expect(outcome).rejects.toBeInstanceOf(Abort);
};

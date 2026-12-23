import { AsyncLocalStorage } from 'node:async_hooks';

import type { Transaction } from './transaction';

const enclosingWork = new AsyncLocalStorage<readonly Transaction[]>();

/** Marks what TypeORM awaits while it runs a statement, such as a subscriber: the transaction can't end before it. */
export const runAsWorkOf = <T>(transaction: Transaction, work: () => Promise<T>) => {
  const enclosing = enclosingWork.getStore() ?? [];
  if (enclosing.includes(transaction)) return work();

  const stillOpen = enclosing.filter(({ isReleased }) => !isReleased);

  return enclosingWork.run([...stillOpen, transaction], work);
};

export const isInsideWorkOf = (transaction: Transaction) =>
  enclosingWork.getStore()?.includes(transaction) ?? false;

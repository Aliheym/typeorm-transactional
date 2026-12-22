import { AsyncLocalStorage } from 'node:async_hooks';
import type { DataSource } from 'typeorm';

interface PlainTransaction {
  readonly dataSource: DataSource;
  isOpen: boolean;
}

const lastTurns = new WeakMap<DataSource | PlainTransaction, Promise<void>>();

const enclosingPlainTransactions = new AsyncLocalStorage<readonly PlainTransaction[]>();

const openPlainTransactions = () =>
  (enclosingPlainTransactions.getStore() ?? []).filter(({ isOpen }) => isOpen);

const queueFor = (dataSource: DataSource) => {
  const enclosing = openPlainTransactions().filter((plain) => plain.dataSource === dataSource);

  return enclosing.at(-1) ?? dataSource;
};

export const waitForTurnToTransact = async (dataSource: DataSource) => {
  const queue = queueFor(dataSource);
  const previousTurn = lastTurns.get(queue) ?? Promise.resolve();
  let endTurn = () => {};
  const ownTurn = new Promise<void>((resolve) => {
    endTurn = resolve;
  });
  const queueAfterOwnTurn = previousTurn.then(() => ownTurn);

  lastTurns.set(queue, queueAfterOwnTurn);
  await previousTurn;

  return endTurn;
};

export const runPlainTransactionInTurn = async <T>(
  dataSource: DataSource,
  runTransaction: () => Promise<T>,
) => {
  const endTurn = await waitForTurnToTransact(dataSource);
  const plain = { dataSource, isOpen: true };

  try {
    return await enclosingPlainTransactions.run(
      [...openPlainTransactions(), plain],
      runTransaction,
    );
  } finally {
    plain.isOpen = false;
    endTurn();
  }
};

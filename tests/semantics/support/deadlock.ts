import { setTimeout as sleep } from 'node:timers/promises';

import type { Ledger } from './ledger';

export const relabel = (
  runner: { query(sql: string): Promise<unknown> },
  from: string,
  to: string,
) => runner.query(`UPDATE ledger SET label = '${to}' WHERE label = '${from}'`);

const lockWaitHeadStartMs = 200;

const rowsThatOutweighTheTransaction = Array.from(
  { length: 20 },
  (_, row) => `('opponent ${row}')`,
).join(', ');

export const startDeadlockOpponent = async (ledger: Ledger) => {
  await ledger.write('x');
  await ledger.write('y');
  const opponent = ledger.dataSource.createQueryRunner();
  await opponent.startTransaction();
  await opponent.query(`INSERT INTO ledger (label) VALUES ${rowsThatOutweighTheTransaction}`);
  await relabel(opponent, 'x', 'x by opponent');
  let closesTheCycle: Promise<unknown> = Promise.resolve();

  const loseDeadlockInside = async () => {
    await relabel(ledger.dataSource, 'y', 'y by transaction');
    const waitsForTheOpponent = relabel(ledger.dataSource, 'x', 'x by transaction');
    await sleep(lockWaitHeadStartMs);
    closesTheCycle = relabel(opponent, 'y', 'y by opponent');

    return waitsForTheOpponent.then(
      () => undefined,
      (error: unknown) => error,
    );
  };

  const end = async () => {
    await closesTheCycle;
    await opponent.rollbackTransaction();
    await opponent.release();
  };

  return { loseDeadlockInside, end };
};

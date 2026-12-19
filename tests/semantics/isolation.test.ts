import { describe, expect } from 'vitest';

import { useLedger } from './support/ledger';
import { change, same, scenario } from './support/intent';
import { createBarrier } from './support/latch';
import { IsolationLevel, Propagation, runInTransaction } from './support/subject';

const ledger = useLedger();

const currentIsolation = async () => {
  const [row] = await ledger.dataSource.query('SHOW transaction_isolation');
  return row.transaction_isolation as string;
};

describe('isolation levels', () => {
  scenario('I01', 'without an isolation level, the database default applies', same, async () => {
    expect(await runInTransaction(currentIsolation)).toBe('read committed');
  });

  scenario('I02', 'an isolation level on a new transaction is applied', same, async () => {
    const isolation = await runInTransaction(currentIsolation, {
      isolationLevel: IsolationLevel.SERIALIZABLE,
    });

    expect(isolation).toBe('serializable');
  });

  scenario(
    'I03',
    'REQUIRED joining with a different isolation level silently keeps the outer level',
    change('§6', 'rejects with an isolation mismatch error (option: only warn)'),
    async () => {
      const isolation = await runInTransaction(() =>
        runInTransaction(currentIsolation, { isolationLevel: IsolationLevel.SERIALIZABLE }),
      );

      expect(isolation).toBe('read committed');
    },
  );

  scenario('I04', 'REQUIRES_NEW applies its own isolation level', same, async () => {
    const levels = await runInTransaction(
      async () => {
        const inner = await runInTransaction(currentIsolation, {
          propagation: Propagation.REQUIRES_NEW,
          isolationLevel: IsolationLevel.REPEATABLE_READ,
        });
        return { outer: await currentIsolation(), inner };
      },
      { isolationLevel: IsolationLevel.SERIALIZABLE },
    );

    expect(levels).toEqual({ outer: 'serializable', inner: 'repeatable read' });
  });

  scenario(
    'I05',
    'NESTED applies its own isolation level',
    change('§6', 'a savepoint cannot change isolation: rejects with an isolation mismatch error'),
    async () => {
      const inner = await runInTransaction(() =>
        runInTransaction(currentIsolation, {
          propagation: Propagation.NESTED,
          isolationLevel: IsolationLevel.SERIALIZABLE,
        }),
      );

      expect(inner).toBe('serializable');
    },
  );

  scenario(
    'I06',
    'a serialization failure rejects with the database error and is not retried',
    same,
    async () => {
      await ledger.write('seed');
      const bothRead = createBarrier(2);
      let attempts = 0;

      const readThenWrite = (label: string) =>
        runInTransaction(
          async () => {
            attempts += 1;
            await ledger.repository.count();
            await bothRead();
            await ledger.write(label);
          },
          { isolationLevel: IsolationLevel.SERIALIZABLE },
        );

      const outcomes = await Promise.allSettled([readThenWrite('a'), readThenWrite('b')]);

      const rejections = outcomes.filter((outcome) => outcome.status === 'rejected');
      expect(rejections).toEqual([
        expect.objectContaining({ reason: expect.objectContaining({ code: '40001' }) }),
      ]);
      expect(attempts).toBe(2);
      expect(await ledger.committedLabels()).toHaveLength(2);
    },
  );
});

import { describe, expect } from 'vitest';

import { useLedger } from './support/ledger';
import { change, same, scenario } from './support/intent';
import { createBarrier, createLatch, nextMacrotask } from './support/latch';
import { Abort, writeThenFailWith, writeWith } from './support/outcomes';
import { Propagation, runInTransaction, runOnTransactionCommit } from './support/subject';

const ledger = useLedger();

const runSiblings = (propagation: Propagation) =>
  runInTransaction(() =>
    Promise.allSettled([
      writeWith(ledger, propagation, 'a'),
      writeThenFailWith(ledger, propagation, 'b'),
    ]),
  );

describe('concurrent transactions', () => {
  scenario(
    'C01',
    "concurrent top-level transactions are isolated: neither sees the other's writes, each has its own outcome",
    same,
    async () => {
      const aWrote = createLatch();
      const bChecked = createLatch();

      const a = runInTransaction(async () => {
        await ledger.write('a');
        aWrote.open();
        await bChecked.opened;
      });
      const b = runInTransaction(async () => {
        await aWrote.opened;
        await ledger.write('b');
        expect(await ledger.repository.countBy({ label: 'a' })).toBe(0);
        bChecked.open();
        throw new Abort();
      });

      const [aOutcome, bOutcome] = await Promise.allSettled([a, b]);

      expect(aOutcome.status).toBe('fulfilled');
      expect(bOutcome).toMatchObject({ status: 'rejected', reason: expect.any(Abort) });
      expect(await ledger.committedLabels()).toEqual(['a']);
    },
  );

  scenario(
    'C02',
    'code running concurrently outside any transaction does not join a running one',
    same,
    async () => {
      const outerWrote = createLatch();
      const outsideDone = createLatch();

      const outer = runInTransaction(async () => {
        await ledger.write('outer');
        outerWrote.open();
        await outsideDone.opened;
        throw new Abort();
      });

      await outerWrote.opened;
      await ledger.write('outside');
      outsideDone.open();

      await expect(outer).rejects.toBeInstanceOf(Abort);
      expect(await ledger.committedLabels()).toEqual(['outside']);
    },
  );

  scenario('C03', 'parallel REQUIRED calls inside one transaction all join it', same, async () => {
    const outcome = runInTransaction(async () => {
      await Promise.all(
        ['a', 'b', 'c'].map((label) => runInTransaction(() => ledger.write(label))),
      );
      throw new Abort();
    });

    await expect(outcome).rejects.toBeInstanceOf(Abort);
    expect(await ledger.committedLabels()).toEqual([]);
  });

  scenario(
    'C04',
    'parallel NESTED siblings run as independent transactions with independent outcomes',
    change('§6', 'parallel NESTED siblings on one transaction are rejected with a clear error'),
    async () => {
      await runSiblings(Propagation.NESTED);

      expect(await ledger.committedLabels()).toEqual(['a']);
    },
  );

  scenario(
    'C05',
    'parallel REQUIRES_NEW siblings run as independent transactions with independent outcomes',
    same,
    async () => {
      await runSiblings(Propagation.REQUIRES_NEW);

      expect(await ledger.committedLabels()).toEqual(['a']);
    },
  );

  scenario(
    'C06',
    'work that outlives the transaction runs outside it and autocommits',
    change('§6', 'rejects with TransactionAlreadyFinishedError naming the transactional call'),
    async () => {
      const finished = createLatch();
      let lateWrite: Promise<void> | undefined;

      await runInTransaction(async () => {
        lateWrite = finished.opened.then(() => ledger.write('late'));
      });
      finished.open();

      await expect(lateWrite).resolves.toBeUndefined();
      expect(await ledger.committedLabels()).toEqual(['late']);
    },
  );

  scenario(
    'C07',
    'hooks of concurrent transactions stay with their own transaction',
    same,
    async () => {
      const events: string[] = [];
      const bothRegistered = createBarrier(2);

      const run = (name: string, fail: boolean) =>
        runInTransaction(async () => {
          runOnTransactionCommit(() => events.push(`${name}:commit`));
          await bothRegistered();
          if (fail) throw new Abort();
        });

      await Promise.allSettled([run('a', false), run('b', true)]);
      await nextMacrotask();

      expect(events).toEqual(['a:commit']);
    },
  );

  scenario('C08', 'many concurrent transactions keep their own context', same, async () => {
    const labels = Array.from({ length: 30 }, (_, index) => `t${String(index).padStart(2, '0')}`);

    await Promise.allSettled(
      labels.map((label, index) =>
        runInTransaction(async () => {
          await nextMacrotask();
          await ledger.write(label);
          await nextMacrotask();
          if (index % 2 === 1) throw new Abort();
        }),
      ),
    );

    expect(await ledger.committedLabels()).toEqual(labels.filter((_, index) => index % 2 === 0));
  });
});

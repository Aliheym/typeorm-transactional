import { afterEach, describe, expect, it } from 'vitest';

import { enableTransactional, runInTransaction as runInCoreTransaction } from '../../src';
import {
  IsolationLevel,
  initializeTransactionalContext,
  type LegacyBehaviour,
  Propagation,
  runInTransaction,
  runOnTransactionCommit,
} from '../../src/compat';
import { database, databaseHas } from './support/database';
import { createLatch, nextMacrotask } from './support/latch';
import { useLedgers } from './support/ledger';
import {
  Abort,
  expectTransactionalError,
  expectUnexpectedRollback,
  swallow,
} from './support/outcomes';
import { subject } from './support/subject';

const everyLegacyBehaviour: LegacyBehaviour = {
  backgroundHooks: true,
  commitAfterCaughtFailure: true,
  ignoreIsolationMismatch: true,
  allowLateWork: true,
  assumeDefaultDataSource: true,
};

const switchOff = (behaviour: keyof LegacyBehaviour) =>
  initializeTransactionalContext({ legacy: { [behaviour]: false } });

const fail = async () => {
  throw new Abort();
};

describe.runIf(subject.name === 'compat')('typeorm-transactional/compat', () => {
  const { default: ledger, second } = useLedgers('default', 'second');

  afterEach(() => {
    initializeTransactionalContext({ legacy: everyLegacyBehaviour });
  });

  describe('with one legacy behaviour switched off', () => {
    it('backgroundHooks: the call waits for its hooks', async () => {
      switchOff('backgroundHooks');
      const events: string[] = [];

      await runInTransaction(async () => {
        runOnTransactionCommit(async () => {
          await nextMacrotask();
          events.push('commit');
        });
      });
      events.push('resolved');

      expect(events).toEqual(['commit', 'resolved']);
    });

    it('commitAfterCaughtFailure: a caught inner failure rolls back and rejects', async () => {
      switchOff('commitAfterCaughtFailure');

      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(runInTransaction(fail));
      });

      await expectUnexpectedRollback(outcome);
      expect(await ledger.committedLabels()).toEqual([]);
    });

    it.runIf(databaseHas('abortsTransactionOnStatementError'))(
      'commitAfterCaughtFailure: a caught statement failure rejects instead of losing the writes',
      async () => {
        switchOff('commitAfterCaughtFailure');

        const outcome = runInTransaction(async () => {
          await ledger.write('outer');
          await swallow(ledger.failWithDatabaseError());
        });

        await expectUnexpectedRollback(outcome);
      },
    );

    it.runIf(databaseHas('isolationStricterThanDefault'))(
      'ignoreIsolationMismatch: joining a weaker transaction rejects',
      async () => {
        switchOff('ignoreIsolationMismatch');

        const outcome = runInTransaction(() =>
          runInTransaction(() => ledger.write('inner'), {
            isolationLevel: IsolationLevel.SERIALIZABLE,
          }),
        );

        await expectTransactionalError(outcome, 'IsolationLevelMismatchError');
      },
    );

    it('allowLateWork: a query and a hook after the transaction finished are rejected', async () => {
      switchOff('allowLateWork');
      const finished = createLatch();
      let lateWrite = Promise.resolve();
      let lateHook = Promise.resolve();

      await runInTransaction(async () => {
        lateWrite = finished.opened.then(() => ledger.write('late'));
        lateHook = finished.opened.then(() => runOnTransactionCommit(() => undefined));
      });
      finished.open();

      await Promise.all([
        expectTransactionalError(lateWrite, 'TransactionAlreadyFinishedError'),
        expectTransactionalError(lateHook, 'TransactionAlreadyFinishedError'),
      ]);
    });

    it('assumeDefaultDataSource: the call takes the DataSource it queries first', async () => {
      switchOff('assumeDefaultDataSource');

      const outcome = runInTransaction(async () => {
        await second.write('a');
        throw new Abort();
      });

      await expect(outcome).rejects.toBeInstanceOf(Abort);
      expect(await second.committedLabels()).toEqual([]);
    });

    it.runIf(database.dialect === 'postgres')(
      'assumeDefaultDataSource: a caught commit failure on another DataSource still commits',
      async () => {
        switchOff('assumeDefaultDataSource');
        await second.dataSource.query(
          'CREATE TABLE claims (label text UNIQUE DEFERRABLE INITIALLY DEFERRED)',
        );
        const failAtCommit = () =>
          second.dataSource.query("INSERT INTO claims (label) VALUES ('a'), ('a')");

        await runInTransaction(async () => {
          await ledger.write('outer');
          await expect(runInTransaction(failAtCommit)).rejects.toThrow(/claims/);
        });

        expect(await ledger.committedLabels()).toEqual(['outer']);
      },
    );

    it('assumeDefaultDataSource: a caught inner failure still commits', async () => {
      switchOff('assumeDefaultDataSource');

      await runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(runInTransaction(fail));
      });

      expect(await ledger.committedLabels()).toEqual(['outer']);
    });
  });

  describe('work that outlives its transaction', () => {
    it('drops a late hook, like 0.x', async () => {
      const finished = createLatch();
      let ran = false;
      let lateHook = Promise.resolve();

      await runInTransaction(async () => {
        lateHook = finished.opened.then(() =>
          runOnTransactionCommit(() => {
            ran = true;
          }),
        );
      });
      finished.open();
      await lateHook;
      await nextMacrotask();

      expect(ran).toBe(false);
    });

    it.runIf(databaseHas('connectionPool'))(
      'runs a query left over from a NESTED call outside the transaction that is still open',
      async () => {
        const outcome = runInTransaction(async () => {
          const nestedReturned = createLatch();
          let lateWrite = Promise.resolve();

          await runInTransaction(
            async () => {
              await ledger.write('nested');
              lateWrite = nestedReturned.opened.then(() => ledger.write('late'));
            },
            { propagation: Propagation.NESTED },
          );
          nestedReturned.open();
          await lateWrite;
          throw new Abort();
        });

        await expect(outcome).rejects.toBeInstanceOf(Abort);
        expect(await ledger.committedLabels()).toEqual(['late']);
      },
    );

    it('runs dataSource.transaction() in its own transaction', async () => {
      const finished = createLatch();
      let lateTransaction: Promise<unknown> = Promise.resolve();

      await runInTransaction(async () => {
        await ledger.write('outer');
        lateTransaction = finished.opened.then(() =>
          ledger.dataSource.transaction((manager) => manager.insert('Entry', { label: 'late' })),
        );
      });
      finished.open();
      await lateTransaction;

      expect(await ledger.committedLabels()).toEqual(['late', 'outer']);
    });
  });

  describe.runIf(!databaseHas('connectionPool'))('on a database with one connection', () => {
    it('rejects REQUIRES_NEW and NOT_SUPPORTED calls inside a transaction, unlike 0.x', async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');

        for (const propagation of [Propagation.REQUIRES_NEW, Propagation.NOT_SUPPORTED]) {
          const inner = runInTransaction(() => ledger.write('inner'), { propagation });
          await expectTransactionalError(inner, 'SingleConnectionError');
        }
      });

      expect(await ledger.committedLabels()).toEqual(['outer']);
    });
  });

  describe('next to code that already uses the 1.0 imports', () => {
    it('both join the same transaction', async () => {
      const outcome = runInTransaction(async () => {
        await runInCoreTransaction(() => ledger.write('core'));
        await runInTransaction(() => ledger.write('compat'));
        throw new Abort();
      });

      await expect(outcome).rejects.toBeInstanceOf(Abort);
      expect(await ledger.committedLabels()).toEqual([]);
    });

    it('a 0.x call joins a 1.0 call that has not queried yet', async () => {
      const outcome = runInCoreTransaction(async () => {
        await runInTransaction(() => ledger.write('compat'));
        throw new Abort();
      });

      await expect(outcome).rejects.toBeInstanceOf(Abort);
      expect(await ledger.committedLabels()).toEqual([]);
    });

    it('a 0.x call retries when its DataSource is enabled with retry', async () => {
      enableTransactional(ledger.dataSource, {
        retry: { attempts: 2, delay: 0, on: (error) => error instanceof Abort },
      });
      const committed: string[] = [];
      let attempt = 0;

      await runInTransaction(async () => {
        attempt += 1;
        const label = `attempt ${attempt}`;
        runOnTransactionCommit(() => committed.push(label));
        await ledger.write(label);
        if (attempt === 1) throw new Abort();
      });
      await nextMacrotask();
      enableTransactional(ledger.dataSource);

      expect(committed).toEqual(['attempt 2']);
      expect(await ledger.committedLabels()).toEqual(['attempt 2']);
    });

    it('a caught failure of a 1.0 call rolls the transaction back', async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(runInCoreTransaction(fail));
      });

      await expectUnexpectedRollback(outcome);
      expect(await ledger.committedLabels()).toEqual([]);
    });
  });
});

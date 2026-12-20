import { describe, expect } from 'vitest';

import { added, scenario } from './support/intent';
import { nextMacrotask } from './support/latch';
import { useLedger } from './support/ledger';
import { Abort, expectUnexpectedRollback, runWith } from './support/outcomes';
import { subject } from './support/subject';

const { runInTransaction, currentTransaction, afterRollback } = subject;

const ledger = useLedger();

describe('currentTransaction()', () => {
  scenario('T01', 'is undefined outside any transaction', added('§8'), async () => {
    expect(currentTransaction()).toBeUndefined();
    await runWith('notSupported', async () => expect(currentTransaction()).toBeUndefined());
  });

  scenario(
    'T02',
    'isNew is true for the call that opened the transaction or savepoint, false for a joined call',
    added('§8'),
    async () => {
      const seen: boolean[] = [];
      const record = async () => {
        seen.push(currentTransaction()?.isNew ?? false);
      };

      await runInTransaction(async () => {
        await record();
        await runInTransaction(record);
        await runWith('nested', record);
        await runWith('requiresNew', record);
      });

      expect(seen).toEqual([true, false, true, true]);
    },
  );

  scenario(
    'T03',
    'setRollbackOnly() by the owner rolls back quietly: the call resolves and rollback hooks run',
    added('§8'),
    async () => {
      const events: string[] = [];

      const outcome = await runInTransaction(async () => {
        afterRollback(() => events.push('rollback'));
        await ledger.write('dry run');
        currentTransaction()?.setRollbackOnly();
        return 'done';
      });
      await nextMacrotask();

      expect(outcome).toBe('done');
      expect(events).toEqual(['rollback']);
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'T04',
    'setRollbackOnly() by a joined call makes the owner reject with UnexpectedRollbackError',
    added('§8'),
    async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        await runInTransaction(async () => currentTransaction()?.setRollbackOnly());
      });

      await expectUnexpectedRollback(outcome);
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'T05',
    'setRollbackOnly() inside a NESTED call rolls back only its savepoint',
    added('§8'),
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        await runWith('nested', async () => {
          await ledger.write('inner');
          currentTransaction()?.setRollbackOnly();
        });
      });

      expect(await ledger.committedLabels()).toEqual(['outer']);
    },
  );

  scenario(
    'T07',
    'the owner can still roll back quietly after catching a failed joined call',
    added('§8'),
    async () => {
      const outcome = await runInTransaction(async () => {
        await ledger.write('outer');
        try {
          await runInTransaction(async () => {
            throw new Abort();
          });
        } catch {
          currentTransaction()?.setRollbackOnly();
          return 'handled';
        }
      });

      expect(outcome).toBe('handled');
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario('T06', 'manager runs its queries in the current transaction', added('§8'), async () => {
    const outcome = runInTransaction(async () => {
      const manager = currentTransaction()?.manager;
      await manager?.query("INSERT INTO ledger (label) VALUES ('via manager')");
      throw new Error('roll back');
    });

    await expect(outcome).rejects.toThrow('roll back');
    expect(await ledger.committedLabels()).toEqual([]);
  });
});

import { describe, expect } from 'vitest';

import { useLedger } from './support/ledger';
import { change, same, scenario } from './support/intent';
import {
  expectToAbort,
  failWithDatabaseError,
  runWith,
  swallow,
  writeThenFailWith,
  writeWith,
} from './support/outcomes';
import { Propagation, runInTransaction } from './support/subject';

const ledger = useLedger();

const failingInner = (propagation: Propagation, label: string) =>
  writeThenFailWith(ledger, propagation, label);

const succeedingInner = (propagation: Propagation, label: string) =>
  writeWith(ledger, propagation, label);

describe('an inner call fails and the outer call catches the error', () => {
  scenario(
    'O01',
    "REQUIRED: the outer transaction commits, including the inner call's partial writes (#46)",
    change(
      '§6',
      'rollback-only: the outer call rolls back and rejects with UnexpectedRollbackError',
    ),
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(failingInner(Propagation.REQUIRED, 'inner'));
      });

      expect(await ledger.committedLabels()).toEqual(['inner', 'outer']);
    },
  );

  scenario(
    'O02',
    'SUPPORTS and MANDATORY behave like REQUIRED: partial writes commit',
    change('§6', 'rollback-only, as O01'),
    async () => {
      await runInTransaction(async () => {
        await swallow(failingInner(Propagation.SUPPORTS, 'supports'));
        await swallow(failingInner(Propagation.MANDATORY, 'mandatory'));
      });

      expect(await ledger.committedLabels()).toEqual(['mandatory', 'supports']);
    },
  );

  scenario(
    'O03',
    'REQUIRES_NEW: only the inner transaction rolls back; the outer commits',
    same,
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(failingInner(Propagation.REQUIRES_NEW, 'inner'));
      });

      expect(await ledger.committedLabels()).toEqual(['outer']);
    },
  );

  scenario(
    'O04',
    'NESTED: only the inner transaction rolls back; the outer commits',
    same,
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(failingInner(Propagation.NESTED, 'inner'));
      });

      expect(await ledger.committedLabels()).toEqual(['outer']);
    },
  );

  scenario(
    'O05',
    'REQUIRED with a database error: Postgres aborts the transaction and later queries in the outer call fail',
    change('§6', 'rollback-only: the outer call rejects with UnexpectedRollbackError'),
    async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(runInTransaction(() => failWithDatabaseError(ledger)));
        await ledger.write('after');
      });

      await expect(outcome).rejects.toThrow(/current transaction is aborted/);
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'O06',
    'REQUIRED with a database error: the outer call resolves although Postgres rolled everything back',
    change(
      '§6',
      'rollback-only: the outer call rejects with UnexpectedRollbackError instead of resolving',
    ),
    async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(runInTransaction(() => failWithDatabaseError(ledger)));
        return 'done';
      });

      await expect(outcome).resolves.toBe('done');
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'O07',
    'NESTED with a database error: the outer transaction is unaffected and commits',
    same,
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(runWith(Propagation.NESTED, () => failWithDatabaseError(ledger)));
        await ledger.write('after');
      });

      expect(await ledger.committedLabels()).toEqual(['after', 'outer']);
    },
  );
});

describe('an inner call succeeds and the outer call then fails', () => {
  const outerThatFailsAfter = (inner: () => Promise<unknown>) =>
    expectToAbort(async () => {
      await ledger.write('outer');
      await inner();
    });

  scenario('O08', 'REQUIRED: the inner writes roll back with the outer', same, async () => {
    await outerThatFailsAfter(() => succeedingInner(Propagation.REQUIRED, 'inner'));

    expect(await ledger.committedLabels()).toEqual([]);
  });

  scenario('O09', 'REQUIRES_NEW: the inner writes stay committed', same, async () => {
    await outerThatFailsAfter(() => succeedingInner(Propagation.REQUIRES_NEW, 'inner'));

    expect(await ledger.committedLabels()).toEqual(['inner']);
  });

  scenario(
    'O10',
    'NESTED: the inner writes stay committed',
    change('§6', 'savepoint released into the outer: the inner writes roll back with the outer'),
    async () => {
      await outerThatFailsAfter(() => succeedingInner(Propagation.NESTED, 'inner'));

      expect(await ledger.committedLabels()).toEqual(['inner']);
    },
  );
});

describe('an inner call touches a row the outer transaction has locked', () => {
  const lockTimeout = /lock timeout/;

  const updateSharedRow = (label: string) =>
    ledger.dataSource.query("UPDATE ledger SET label = $1 WHERE label LIKE 'shared%'", [label]);

  const outerHoldingTheSharedRowLock = async (inner: () => Promise<unknown>) => {
    await ledger.write('shared');
    await runInTransaction(async () => {
      await updateSharedRow('shared by outer');
      await inner();
    });
  };

  const innerUpdatingTheSharedRow = (propagation: Propagation) =>
    runWith(propagation, async () => {
      await ledger.dataSource.query("SET LOCAL lock_timeout = '300ms'");
      await updateSharedRow('shared by inner');
    });

  scenario(
    'O11',
    'REQUIRES_NEW waits on the outer transaction and deadlocks with it',
    same,
    async () => {
      await outerHoldingTheSharedRowLock(() =>
        expect(innerUpdatingTheSharedRow(Propagation.REQUIRES_NEW)).rejects.toThrow(lockTimeout),
      );
    },
  );

  scenario(
    'O12',
    'NESTED waits on the outer transaction and deadlocks with it',
    change('§6', 'savepoint on the same connection: the update succeeds'),
    async () => {
      await outerHoldingTheSharedRowLock(() =>
        expect(innerUpdatingTheSharedRow(Propagation.NESTED)).rejects.toThrow(lockTimeout),
      );
    },
  );
});

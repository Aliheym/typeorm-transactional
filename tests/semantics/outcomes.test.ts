import { setTimeout as sleep } from 'node:timers/promises';

import { describe, expect } from 'vitest';
import { database, databaseHas } from './support/database';
import { added, change, same, scenario } from './support/intent';
import { nextMacrotask } from './support/latch';
import { useLedger } from './support/ledger';
import {
  Abort,
  expectToAbort,
  expectUnexpectedRollback,
  runWith,
  swallow,
  writeThenFailWith,
  writeWith,
} from './support/outcomes';
import { byVersion, forVersion, type Propagation, subject } from './support/subject';

const { runInTransaction, afterCommit, afterRollback } = subject;

const ledger = useLedger();

const failingInner = (propagation: Propagation, label: string) =>
  writeThenFailWith(ledger, propagation, label);

const succeedingInner = (propagation: Propagation, label: string) =>
  writeWith(ledger, propagation, label);

const expectCommittedIn06AndUnexpectedRollbackIn10 = (
  outcome: Promise<unknown>,
  committedIn06: string[],
) =>
  forVersion({
    '0.6': async () => {
      await outcome;
      expect(await ledger.committedLabels()).toEqual(committedIn06);
    },
    '1.0': async () => {
      await expectUnexpectedRollback(outcome);
      expect(await ledger.committedLabels()).toEqual([]);
    },
  });

describe('an inner call fails and the outer call catches the error', () => {
  scenario(
    'O01',
    'REQUIRED inner call writes, fails, and the outer catches the error (#46)',
    change(
      '§6',
      '0.6 commits the outer and the partial inner writes; 1.0 marks rollback-only, rolls back and rejects with UnexpectedRollbackError',
    ),
    async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(failingInner('required', 'inner'));
      });

      await expectCommittedIn06AndUnexpectedRollbackIn10(outcome, ['inner', 'outer']);
    },
  );

  scenario(
    'O02',
    'SUPPORTS and MANDATORY inner calls fail and the outer catches the errors',
    change('§6', 'as O01'),
    async () => {
      const outcome = runInTransaction(async () => {
        await swallow(failingInner('supports', 'supports'));
        await swallow(failingInner('mandatory', 'mandatory'));
      });

      await expectCommittedIn06AndUnexpectedRollbackIn10(outcome, ['mandatory', 'supports']);
    },
  );

  scenario(
    'O03',
    'REQUIRES_NEW: only the inner transaction rolls back; the outer commits',
    same,
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(failingInner('requiresNew', 'inner'));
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
        await swallow(failingInner('nested', 'inner'));
      });

      expect(await ledger.committedLabels()).toEqual(['outer']);
    },
  );

  scenario(
    'O05',
    'REQUIRED with a database error: Postgres aborts the transaction, so later queries in the outer call fail and it rolls back',
    same,
    async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(runInTransaction(() => ledger.failWithDatabaseError()));
        await ledger.write('after');
      });

      await expect(outcome).rejects.toSatisfy(database.errors.isAbortedTransaction);
      expect(await ledger.committedLabels()).toEqual([]);
    },
    { onlyOn: 'abortsTransactionOnStatementError' },
  );

  scenario(
    'O06',
    'REQUIRED inner call hits a database error, the outer catches it and returns without querying',
    change(
      '§6',
      '0.6 resolves, with nothing committed where the database aborted the transaction (Postgres); 1.0 rejects with UnexpectedRollbackError',
    ),
    async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(runInTransaction(() => ledger.failWithDatabaseError()));
        return 'done';
      });

      const committedIn06 = databaseHas('abortsTransactionOnStatementError') ? [] : ['outer'];
      await expectCommittedIn06AndUnexpectedRollbackIn10(outcome, committedIn06);
    },
  );

  scenario(
    'O29',
    'REQUIRED with a database error on a database that keeps the transaction open: the outer catches it and keeps writing',
    change(
      '§6',
      '0.6 commits the outer writes; 1.0 marks rollback-only, rolls back and rejects with UnexpectedRollbackError',
    ),
    async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(runInTransaction(() => ledger.failWithDatabaseError()));
        await ledger.write('after');
      });

      await expectCommittedIn06AndUnexpectedRollbackIn10(outcome, ['after', 'outer']);
    },
    { notOn: 'abortsTransactionOnStatementError' },
  );

  scenario(
    'O07',
    'NESTED with a database error: the outer transaction is unaffected and commits',
    same,
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(runWith('nested', () => ledger.failWithDatabaseError()));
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
    await outerThatFailsAfter(() => succeedingInner('required', 'inner'));

    expect(await ledger.committedLabels()).toEqual([]);
  });

  scenario(
    'O09',
    'REQUIRES_NEW: the inner writes stay committed',
    same,
    async () => {
      await outerThatFailsAfter(() => succeedingInner('requiresNew', 'inner'));

      expect(await ledger.committedLabels()).toEqual(['inner']);
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'O10',
    'NESTED inner writes when the outer then fails',
    change('§6', '0.6 keeps them committed; 1.0 rolls them back with the outer (savepoint)', {
      compat: '1.0',
    }),
    async () => {
      await outerThatFailsAfter(() => succeedingInner('nested', 'inner'));

      expect(await ledger.committedLabels()).toEqual(byVersion({ '0.6': ['inner'], '1.0': [] }));
    },
  );
});

describe('an inner call touches a row the outer transaction has locked', () => {
  const updateSharedRow = (label: string) =>
    ledger.repository
      .createQueryBuilder()
      .update()
      .set({ label })
      .where('label LIKE :shared', { shared: 'shared%' })
      .execute();

  const outerHoldingTheSharedRowLock = async (inner: () => Promise<unknown>) => {
    await ledger.write('shared');
    await runInTransaction(async () => {
      await updateSharedRow('shared by outer');
      await inner();
    });
  };

  const innerUpdatingTheSharedRow = (propagation: Propagation) =>
    runWith(propagation, async () => {
      await ledger.limitLockWait();
      await updateSharedRow('shared by inner');
    });

  scenario(
    'O11',
    'REQUIRES_NEW waits on the outer transaction and deadlocks with it',
    same,
    async () => {
      await outerHoldingTheSharedRowLock(() =>
        expect(innerUpdatingTheSharedRow('requiresNew')).rejects.toSatisfy(
          database.errors.isLockTimeout,
        ),
      );
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'O12',
    'NESTED updates a row the outer has locked',
    change('§6', '0.6 deadlocks with the outer; 1.0 succeeds (savepoint on the same connection)', {
      compat: '1.0',
    }),
    async () => {
      await outerHoldingTheSharedRowLock(() =>
        forVersion({
          '0.6': () =>
            expect(innerUpdatingTheSharedRow('nested')).rejects.toSatisfy(
              database.errors.isLockTimeout,
            ),
          '1.0': () => innerUpdatingTheSharedRow('nested'),
        }),
      );

      expect(await ledger.committedLabels()).toEqual(
        byVersion({ '0.6': ['shared by outer'], '1.0': ['shared by inner'] }),
      );
    },
    { onlyOn: 'connectionPool' },
  );
});

class PaymentDeclined extends Error {}

describe('commit on error (#59)', () => {
  scenario(
    'O13',
    'an error listed in noRollbackFor commits the transaction and still rejects with that error',
    added('§9'),
    async () => {
      const failure = new PaymentDeclined();
      const events: string[] = [];

      const outcome = runInTransaction(
        async () => {
          afterCommit(() => events.push('commit'));
          await ledger.write('declined payment');
          throw failure;
        },
        { noRollbackFor: [PaymentDeclined] },
      );

      await expect(outcome).rejects.toBe(failure);
      expect(events).toEqual(['commit']);
      expect(await ledger.committedLabels()).toEqual(['declined payment']);
    },
  );

  scenario(
    'O14',
    'a caught inner error listed in noRollbackFor does not mark the outer rollback-only',
    added('§6/§9'),
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(
          runInTransaction(
            async () => {
              await ledger.write('inner');
              throw new PaymentDeclined();
            },
            { noRollbackFor: [PaymentDeclined] },
          ),
        );
      });

      expect(await ledger.committedLabels()).toEqual(['inner', 'outer']);
    },
  );

  scenario('O15', 'noRollbackFor as a function decides per error', added('§9'), async () => {
    const failure = new PaymentDeclined();

    const outcome = runInTransaction(
      async () => {
        await ledger.write('declined payment');
        throw failure;
      },
      { noRollbackFor: (error) => error instanceof PaymentDeclined },
    );

    await expect(outcome).rejects.toBe(failure);
    expect(await ledger.committedLabels()).toEqual(['declined payment']);
  });
});

describe('rollback-only exemptions and scopes', () => {
  scenario(
    'O16',
    'a caught failure of a readOnly inner call does not mark the outer rollback-only',
    added('§6'),
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(
          runInTransaction(
            async () => {
              await ledger.repository.count();
              throw new Abort();
            },
            { readOnly: true },
          ),
        );
      });

      expect(await ledger.committedLabels()).toEqual(['outer']);
    },
  );

  scenario(
    'O17',
    'a caught REQUIRED failure inside a NESTED call rolls back only that NESTED call',
    added('§6'),
    async () => {
      let nestedOutcome: Promise<unknown> | undefined;

      await runInTransaction(async () => {
        await ledger.write('outer');
        nestedOutcome = runWith('nested', async () => {
          await ledger.write('nested');
          await swallow(failingInner('required', 'inner'));
        });
        await swallow(nestedOutcome);
      });

      await expectUnexpectedRollback(nestedOutcome as Promise<unknown>);
      expect(await ledger.committedLabels()).toEqual(['outer']);
    },
  );

  scenario(
    'O18',
    'a failed NESTED call inside a plain REQUIRED call rolls back only the NESTED work',
    added('§6'),
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        await runWith('required', async () => {
          await ledger.write('middle');
          await swallow(failingInner('nested', 'nested'));
        });
      });

      expect(await ledger.committedLabels()).toEqual(['middle', 'outer']);
    },
  );

  scenario(
    'O19',
    'a noRollbackFor function that throws rolls back and rejects with the original error',
    added('§9'),
    async () => {
      const brokenPredicate = () => {
        throw new TypeError('broken predicate');
      };

      await expectToAbort(() => ledger.write('a'), { noRollbackFor: brokenPredicate });

      expect(await ledger.committedLabels()).toEqual([]);
      await runInTransaction(() => ledger.write('next'));
      expect(await ledger.committedLabels()).toEqual(['next']);
    },
  );

  scenario(
    'O20',
    'a failed dataSource.transaction() rolls back its work even when the outer lists the error in noRollbackFor',
    added('§9'),
    async () => {
      await runInTransaction(
        async () => {
          await swallow(
            ledger.dataSource.transaction(async (manager) => {
              await manager.insert('Entry', { label: 'declined' });
              throw new PaymentDeclined();
            }),
          );
          await ledger.write('after');
        },
        { noRollbackFor: [PaymentDeclined] },
      );

      expect(await ledger.committedLabels()).toEqual(['after']);
    },
  );

  scenario(
    'O21',
    'a noRollbackFor list with an undefined entry rolls back and rejects with the original error',
    added('§9'),
    async () => {
      const brokenList = [undefined as unknown as typeof PaymentDeclined, PaymentDeclined];

      await expectToAbort(() => ledger.write('a'), { noRollbackFor: brokenList });

      expect(await ledger.committedLabels()).toEqual([]);
      await runInTransaction(() => ledger.write('next'));
      expect(await ledger.committedLabels()).toEqual(['next']);
    },
  );
});

const settled = (outcome: Promise<unknown>) =>
  outcome.then(
    (value) => ({ resolved: value }),
    (error: unknown) => ({ rejected: (error as Error).name }),
  );

const writeOrderThenObserve = async (body: () => Promise<unknown>) => {
  const events: string[] = [];

  const outcome = await settled(
    runInTransaction(async () => {
      afterCommit(() => void events.push('commit'));
      afterRollback(() => void events.push('rollback'));
      await ledger.write('order');
      return body();
    }),
  );
  await nextMacrotask();

  return { outcome, events, committed: await ledger.committedLabels() };
};

const rolledBackWithoutCommit = {
  outcome: { rejected: 'UnexpectedRollbackError' },
  events: ['rollback'],
  committed: [],
};

const committedTheOrder = {
  outcome: { resolved: 'done' },
  events: ['commit'],
  committed: ['order'],
};

describe('a statement fails and the function itself catches the error', () => {
  scenario(
    'O22',
    'a caught duplicate-key error as the last statement never reports a commit that did not happen',
    added('§6'),
    async () => {
      const result = await writeOrderThenObserve(async () => {
        await swallow(ledger.write('order'));
        return 'done';
      });

      expect(result).toEqual(rolledBackWithoutCommit);
    },
    { onlyOn: 'abortsTransactionOnStatementError' },
  );

  scenario(
    'O23',
    'a caught database error from a plain query, with no later query, never reports a commit that did not happen',
    added('§6'),
    async () => {
      const result = await writeOrderThenObserve(async () => {
        await swallow(ledger.failWithDatabaseError());
        return 'done';
      });

      expect(result).toEqual(rolledBackWithoutCommit);
    },
    { onlyOn: 'abortsTransactionOnStatementError' },
  );

  scenario(
    'O24',
    'the same caught error inside a NESTED call leaves the outer able to commit',
    added('§6'),
    async () => {
      const result = await writeOrderThenObserve(async () => {
        await swallow(runInTransaction(() => ledger.write('order'), { propagation: 'nested' }));
        return 'done';
      });

      expect(result).toEqual(committedTheOrder);
    },
  );
  scenario(
    'O25',
    'a NESTED call that catches its own failed statement rejects, and the outer transaction still commits',
    added('§6'),
    async () => {
      const catchOwnFailure = async () => {
        await ledger.write('2 inner');
        await swallow(ledger.failWithDatabaseError());
      };

      const outcome = await settled(
        runInTransaction(async () => {
          await ledger.write('1 before');
          await swallow(runInTransaction(catchOwnFailure, { propagation: 'nested' }));
          await ledger.write('3 after');
          return 'done';
        }),
      );

      expect({ outcome, committed: await ledger.committedLabels() }).toEqual({
        outcome: { resolved: 'done' },
        committed: ['1 before', '3 after'],
      });
    },
    { onlyOn: 'abortsTransactionOnStatementError' },
  );

  scenario(
    'O26',
    'the same inside dataSource.transaction() within a transaction',
    added('§6'),
    async () => {
      const catchOwnFailure = () =>
        ledger.dataSource.transaction(() => swallow(ledger.failWithDatabaseError()));

      const outcome = await settled(
        runInTransaction(async () => {
          await ledger.write('1 before');
          await swallow(catchOwnFailure());
          await ledger.write('3 after');
          return 'done';
        }),
      );

      expect({ outcome, committed: await ledger.committedLabels() }).toEqual({
        outcome: { resolved: 'done' },
        committed: ['1 before', '3 after'],
      });
    },
    { onlyOn: 'abortsTransactionOnStatementError' },
  );

  scenario(
    'O30',
    'caught statement errors on a database that keeps the transaction open leave it intact, and it commits',
    same,
    async () => {
      const result = await writeOrderThenObserve(async () => {
        await swallow(ledger.write('order'));
        await swallow(ledger.failWithDatabaseError());
        return 'done';
      });

      expect(result).toEqual(committedTheOrder);
    },
    { notOn: 'abortsTransactionOnStatementError' },
  );
});

const relabel = (runner: { query(sql: string): Promise<unknown> }, from: string, to: string) =>
  runner.query(`UPDATE ledger SET label = '${to}' WHERE label = '${from}'`);

const lockWaitHeadStartMs = 200;

const rowsThatOutweighTheTransaction = Array.from(
  { length: 20 },
  (_, row) => `('opponent ${row}')`,
).join(', ');

const startDeadlockOpponent = async () => {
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

const writeOrderThenLoseADeadlock = async (
  afterTheDeadlock: () => Promise<unknown>,
  { insideNested = false } = {},
) => {
  const opponent = await startDeadlockOpponent();
  let caughtError: unknown;
  const loseDeadlock = async () => {
    caughtError = await opponent.loseDeadlockInside();
  };

  const result = await writeOrderThenObserve(async () => {
    await (insideNested ? swallow(runWith('nested', loseDeadlock)) : loseDeadlock());
    return afterTheDeadlock();
  });
  await opponent.end();

  expect(caughtError).toSatisfy(database.errors.isDeadlock);
  return result;
};

const keptOnlyTheSeedRows = ['x', 'y'];

describe('the transaction loses a deadlock and the function catches the error', () => {
  scenario(
    'O31',
    'later writes never commit on their own: the call rejects and nothing it wrote is kept',
    added('§6'),
    async () => {
      const result = await writeOrderThenLoseADeadlock(async () => {
        await ledger.write('after the deadlock');
        return 'done';
      });

      expect(result).toEqual({
        outcome: { rejected: expect.any(String) },
        events: ['rollback'],
        committed: keptOnlyTheSeedRows,
      });
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'O32',
    'with no later query, the call never reports a commit that did not happen',
    added('§6'),
    async () => {
      const result = await writeOrderThenLoseADeadlock(async () => 'done');

      expect(result).toEqual({ ...rolledBackWithoutCommit, committed: keptOnlyTheSeedRows });
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'O33',
    'inside a NESTED call on a database that rolls back the whole transaction on a deadlock, the outer rejects and nothing it wrote is kept',
    added('§6'),
    async () => {
      const result = await writeOrderThenLoseADeadlock(async () => 'done', { insideNested: true });

      expect(result).toEqual({ ...rolledBackWithoutCommit, committed: keptOnlyTheSeedRows });
    },
    { onlyOn: 'rollsBackTransactionOnDeadlock' },
  );
});

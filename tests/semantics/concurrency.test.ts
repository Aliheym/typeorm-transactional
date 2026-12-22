import { describe, expect } from 'vitest';
import { added, change, same, scenario } from './support/intent';
import { createBarrier, createLatch, nextMacrotask } from './support/latch';
import { useLedger } from './support/ledger';
import {
  Abort,
  expectTransactionalError,
  runWith,
  swallowAbort,
  writeThenFailWith,
  writeWith,
} from './support/outcomes';
import { byVersion, forVersion, type Propagation, subject } from './support/subject';

const { runInTransaction, afterCommit } = subject;

const ledger = useLedger();

const runSiblings = (propagation: Propagation) =>
  runInTransaction(() =>
    Promise.allSettled([
      writeWith(ledger, propagation, 'a'),
      writeThenFailWith(ledger, propagation, 'b'),
    ]),
  );

const writeOutsideWhileAFailingTransactionIsOpen = async () => {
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
};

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
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'C02',
    'code running concurrently outside any transaction does not join a running one',
    same,
    async () => {
      await writeOutsideWhileAFailingTransactionIsOpen();

      expect(await ledger.committedLabels()).toEqual(['outside']);
    },
    { onlyOn: 'connectionPool' },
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
    'parallel NESTED siblings',
    change(
      '§6',
      '0.6 runs them as independent transactions; 1.0 rejects a parallel sibling with a TransactionalError',
      { compat: '1.0' },
    ),
    async () => {
      const outcomes = await runSiblings('nested');

      await forVersion({
        '0.6': async () => {
          expect(outcomes.map((outcome) => outcome.status)).toEqual(['fulfilled', 'rejected']);
          expect(await ledger.committedLabels()).toEqual(['a']);
        },
        '1.0': async () =>
          expect(outcomes).toContainEqual({
            status: 'rejected',
            reason: expect.any(subject.TransactionalError),
          }),
      });
    },
  );

  scenario(
    'C05',
    'parallel REQUIRES_NEW siblings run as independent transactions with independent outcomes',
    same,
    async () => {
      await runSiblings('requiresNew');

      expect(await ledger.committedLabels()).toEqual(['a']);
    },
  );

  scenario(
    'C06',
    'work that outlives the transaction queries after it finished',
    change(
      '§6',
      '0.6 runs it outside the transaction and autocommits; 1.0 rejects with TransactionAlreadyFinishedError',
    ),
    async () => {
      const finished = createLatch();
      let lateWrite = Promise.resolve();

      await runInTransaction(async () => {
        lateWrite = finished.opened.then(() => ledger.write('late'));
      });
      finished.open();

      await forVersion({
        '0.6': () => expect(lateWrite).resolves.toBeUndefined(),
        '1.0': () => expectTransactionalError(lateWrite, 'TransactionAlreadyFinishedError'),
      });
      expect(await ledger.committedLabels()).toEqual(byVersion({ '0.6': ['late'], '1.0': [] }));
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
          afterCommit(() => events.push(`${name}:commit`));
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

  scenario(
    'C09',
    'dataSource.transaction() calls started in parallel inside a transaction',
    added('§5'),
    async () => {
      const outcome = runInTransaction(() =>
        Promise.all([
          ledger.dataSource.transaction((manager) => manager.insert('Entry', { label: 'a' })),
          ledger.dataSource.transaction((manager) => manager.insert('Entry', { label: 'b' })),
        ]),
      );

      await expectTransactionalError(outcome, 'ParallelSavepointError');
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'C10',
    'manager.transaction() calls started in parallel on one manager',
    added('§5'),
    async () => {
      const outcome = runInTransaction(() =>
        ledger.dataSource.transaction((manager) =>
          Promise.all([
            manager.transaction((inner) => inner.insert('Entry', { label: 'a' })),
            manager.transaction((inner) => inner.insert('Entry', { label: 'b' })),
          ]),
        ),
      );

      await expectTransactionalError(outcome, 'ParallelSavepointError');
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'C11',
    'a requiresNew call from work that outlived its transaction runs in its own transaction',
    added('§6'),
    async () => {
      let late: Promise<unknown> | undefined;

      await runInTransaction(async () => {
        late = (async () => {
          await nextMacrotask();
          await writeWith(ledger, 'requiresNew', 'late');
        })();
      });
      await late;

      expect(await ledger.committedLabels()).toEqual(['late']);
    },
  );

  scenario(
    'C12',
    'a query from a NESTED call that already returned is rejected and the outer commits',
    added('§6'),
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');

        let late: Promise<unknown> | undefined;
        await runWith('nested', async () => {
          late = (async () => {
            await nextMacrotask();
            await ledger.write('late');
          })();
        });

        await expectTransactionalError(late as Promise<unknown>, 'TransactionAlreadyFinishedError');
      });

      expect(await ledger.committedLabels()).toEqual(['outer']);
    },
  );

  scenario(
    'C13',
    "a sibling's query while a NESTED call's savepoint is open is rejected, not rolled back with it",
    added('§6'),
    async () => {
      const nestedWrote = createLatch();
      const siblingTried = createLatch();
      let siblingOutcome: Promise<unknown> | undefined;

      await runInTransaction(async () => {
        siblingOutcome = (async () => {
          await nestedWrote.opened;
          try {
            await ledger.write('sibling');
          } finally {
            siblingTried.open();
          }
        })();
        const siblingSettled = siblingOutcome.catch(() => undefined);

        await swallowAbort(
          runWith('nested', async () => {
            await ledger.write('nested');
            nestedWrote.open();
            await siblingTried.opened;
            throw new Abort();
          }),
        );
        await siblingSettled;
      });

      await expectTransactionalError(siblingOutcome as Promise<unknown>, 'ParallelSavepointError');
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'C14',
    "dataSource.transaction() from a sibling while another call's dataSource.transaction() is open",
    added('§5'),
    async () => {
      const firstInserted = createLatch();
      const siblingTried = createLatch();
      let siblingOutcome: Promise<unknown> | undefined;

      await runInTransaction(async () => {
        const first = ledger.dataSource.transaction(async (manager) => {
          await manager.insert('Entry', { label: 'first' });
          firstInserted.open();
          await siblingTried.opened;
          throw new Abort();
        });
        siblingOutcome = (async () => {
          await firstInserted.opened;
          try {
            await ledger.dataSource.transaction((manager) =>
              manager.insert('Entry', { label: 'sibling' }),
            );
          } finally {
            siblingTried.open();
          }
        })();
        const siblingSettled = siblingOutcome.catch(() => undefined);

        await swallowAbort(first);
        await siblingSettled;
      });

      await expectTransactionalError(siblingOutcome as Promise<unknown>, 'ParallelSavepointError');
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'C15',
    "a sibling's query while a savepoint inside a NESTED call is open is rejected",
    added('§6'),
    async () => {
      const nestedInserted = createLatch();
      const siblingTried = createLatch();
      let siblingOutcome: Promise<unknown> | undefined;

      await runInTransaction(async () => {
        siblingOutcome = (async () => {
          await nestedInserted.opened;
          try {
            await ledger.write('sibling');
          } finally {
            siblingTried.open();
          }
        })();
        const siblingSettled = siblingOutcome.catch(() => undefined);

        await swallowAbort(
          runWith('nested', () =>
            ledger.dataSource.transaction(async (manager) => {
              await manager.insert('Entry', { label: 'nested' });
              nestedInserted.open();
              await siblingTried.opened;
              throw new Abort();
            }),
          ),
        );
        await siblingSettled;
      });

      await expectTransactionalError(siblingOutcome as Promise<unknown>, 'ParallelSavepointError');
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'C16',
    "a sibling's write started with a failing dataSource.transaction() is never lost silently",
    added('§5'),
    async () => {
      const [, sibling] = await runInTransaction(() =>
        Promise.allSettled([
          ledger.dataSource.transaction(async (manager) => {
            await manager.insert('Entry', { label: 'failed' });
            throw new Abort();
          }),
          ledger.write('sibling'),
        ]),
      );

      const siblingCommitted = await ledger.isCommitted('sibling');
      expect(siblingCommitted).toBe(sibling.status === 'fulfilled');
      expect(await ledger.isCommitted('failed')).toBe(false);
    },
  );

  scenario(
    'C17',
    'a plain call started by work that outlived its transaction runs its own transaction',
    added('§6'),
    async () => {
      let background: Promise<unknown> | undefined;

      await runInTransaction(async () => {
        await ledger.write('outer');
        background = (async () => {
          await nextMacrotask();
          await runInTransaction(() => ledger.write('background'), {
            isolationLevel: 'serializable',
          });
        })();
      });
      await background;

      expect((await ledger.committedLabels()).sort()).toEqual(['background', 'outer']);
    },
  );

  scenario(
    'C18',
    'nested, supports and mandatory calls started by work that outlived its transaction act as if there were no outer',
    added('§6'),
    async () => {
      let background: Promise<unknown> | undefined;

      await runInTransaction(async () => {
        await ledger.write('outer');
        background = (async () => {
          await nextMacrotask();
          await runWith('nested', () => ledger.write('nested'));
          await runWith('supports', () => ledger.write('supports'));
          await expectTransactionalError(
            runWith('mandatory', () => ledger.write('mandatory')),
            'TransactionRequiredError',
          );
        })();
      });
      await background;

      expect((await ledger.committedLabels()).sort()).toEqual(['nested', 'outer', 'supports']);
    },
  );

  scenario(
    'C19',
    'a NESTED call inside a plain call started by work that outlived its transaction rolls back with that plain call',
    added('§6'),
    async () => {
      let backgroundError: Promise<unknown> | undefined;

      await runInTransaction(async () => {
        await ledger.write('outer');
        backgroundError = (async () => {
          await nextMacrotask();
          await runInTransaction(async () => {
            await runWith('nested', () => ledger.write('nested'));
            throw new Abort();
          });
        })().catch((error: unknown) => error);
      });
      expect(await backgroundError).toBeInstanceOf(Abort);

      expect(await ledger.committedLabels()).toEqual(['outer']);
    },
  );
});

describe('concurrent transactions on a database with one connection', () => {
  scenario(
    'C20',
    'concurrent top-level transactions run one after another, each with its own outcome',
    added('§5'),
    async () => {
      const a = runInTransaction(async () => {
        await ledger.write('a');
        await nextMacrotask();
        await ledger.write('a again');
        throw new Abort();
      });
      const b = runInTransaction(() => ledger.write('b'));

      const [aOutcome, bOutcome] = await Promise.allSettled([a, b]);

      expect(aOutcome).toMatchObject({ status: 'rejected', reason: expect.any(Abort) });
      expect(bOutcome.status).toBe('fulfilled');
      expect(await ledger.committedLabels()).toEqual(['b']);
    },
    { notOn: 'connectionPool' },
  );

  scenario(
    'C21',
    'a write outside any transaction while one is open runs inside it and rolls back with it (known limit)',
    added('§5'),
    async () => {
      await writeOutsideWhileAFailingTransactionIsOpen();

      expect(await ledger.committedLabels()).toEqual([]);
    },
    { notOn: 'connectionPool' },
  );

  scenario(
    'C22',
    'dataSource.transaction() outside a call waits for an open transaction and keeps its own writes',
    added('§5'),
    async () => {
      const outerWrote = createLatch();
      const outer = runInTransaction(async () => {
        await ledger.write('outer');
        outerWrote.open();
        await nextMacrotask();
        throw new Abort();
      });

      await outerWrote.opened;
      const plain = ledger.dataSource.transaction((manager) =>
        manager.insert('Entry', { label: 'plain' }),
      );

      await expect(outer).rejects.toBeInstanceOf(Abort);
      await plain;
      expect(await ledger.committedLabels()).toEqual(['plain']);
    },
    { notOn: 'connectionPool' },
  );

  scenario(
    'C23',
    'a transactional call waits for an open dataSource.transaction()',
    added('§5'),
    async () => {
      const plainWrote = createLatch();
      const plain = ledger.dataSource.transaction(async (manager) => {
        await manager.insert('Entry', { label: 'plain' });
        plainWrote.open();
        await nextMacrotask();
        throw new Abort();
      });

      await plainWrote.opened;
      const call = runInTransaction(() => ledger.write('call'));

      await expect(plain).rejects.toBeInstanceOf(Abort);
      await call;
      expect(await ledger.committedLabels()).toEqual(['call']);
    },
    { notOn: 'connectionPool' },
  );

  scenario(
    'C24',
    'transactions started inside dataSource.transaction() are savepoints in it, not waiting for it',
    added('§5'),
    async () => {
      await ledger.dataSource.transaction(async (manager) => {
        await manager.insert('Entry', { label: 'plain' });
        await runInTransaction(() => ledger.write('call'));
        await ledger.dataSource.transaction((inner) => inner.insert('Entry', { label: 'inner' }));
        await swallowAbort(writeThenFailWith(ledger, 'required', 'undone'));
      });

      expect(await ledger.committedLabels()).toEqual(['call', 'inner', 'plain']);
    },
    { notOn: 'connectionPool' },
  );

  scenario(
    'C25',
    'work left running by dataSource.transaction() waits its turn after that transaction ended',
    added('§5'),
    async () => {
      const plainEnded = createLatch();
      let leftRunning: Promise<void> | undefined;
      await ledger.dataSource.transaction(async () => {
        leftRunning = plainEnded.opened.then(() => runInTransaction(() => ledger.write('late')));
      });

      const outer = runInTransaction(async () => {
        await ledger.write('outer');
        plainEnded.open();
        await nextMacrotask();
        throw new Abort();
      });

      await expect(outer).rejects.toBeInstanceOf(Abort);
      await leftRunning;
      expect(await ledger.committedLabels()).toEqual(['late']);
    },
    { notOn: 'connectionPool' },
  );

  scenario(
    'C26',
    'parallel calls inside dataSource.transaction() take turns, each with its own outcome',
    added('§5'),
    async () => {
      await ledger.dataSource.transaction(async () => {
        await Promise.allSettled([
          runInTransaction(async () => {
            await ledger.write('undone');
            await nextMacrotask();
            throw new Abort();
          }),
          runInTransaction(() => ledger.write('kept')),
        ]);
      });

      expect(await ledger.committedLabels()).toEqual(['kept']);
    },
    { notOn: 'connectionPool' },
  );

  scenario(
    'C27',
    'dataSource.transaction() in a NOT_SUPPORTED call inside a transaction is refused, not left waiting',
    added('§5'),
    async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        await runWith('notSupported', () =>
          ledger.dataSource.transaction((manager) => manager.insert('Entry', { label: 'inner' })),
        );
      });

      await expectTransactionalError(outcome, 'SingleConnectionError');
      expect(await ledger.committedLabels()).toEqual([]);
    },
    { notOn: 'connectionPool' },
  );
});

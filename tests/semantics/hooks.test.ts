import { describe, expect } from 'vitest';
import { change, open, same, scenario } from './support/intent';
import { captureProcessErrors, nextMacrotask } from './support/latch';
import { useLedger } from './support/ledger';
import { Abort, failWithDatabaseError, swallow } from './support/outcomes';
import {
  Propagation,
  runInTransaction,
  runOnTransactionCommit,
  runOnTransactionComplete,
  runOnTransactionRollback,
} from './support/subject';

const ledger = useLedger();

const createRecorder = () => {
  const events: string[] = [];
  const record = (event: string) => () => {
    events.push(event);
  };
  const registerAll = (scope: string) => {
    runOnTransactionCommit(record(`${scope}:commit`));
    runOnTransactionRollback(record(`${scope}:rollback`));
    runOnTransactionComplete(record(`${scope}:complete`));
  };
  return { events, record, registerAll };
};

const hooksDrained = nextMacrotask;

describe('hooks of a single transaction', () => {
  scenario('H01', 'the commit hook runs after the data is committed', same, async () => {
    let committedInHook: boolean | undefined;

    await runInTransaction(async () => {
      await ledger.write('a');
      // biome-ignore lint/nursery/noMisusedPromises: 0.6 runs async hooks without awaiting them
      runOnTransactionCommit(async () => {
        committedInHook = await ledger.isCommitted('a');
      });
    });
    await hooksDrained();
    await expect.poll(() => committedInHook).toBe(true);
  });

  scenario(
    'H02',
    'hooks run after the call has resolved and the caller has moved on',
    change('§7', 'after-hooks are awaited before the outermost call resolves'),
    async () => {
      const { events, record } = createRecorder();

      await runInTransaction(async () => {
        runOnTransactionCommit(record('commit'));
        runOnTransactionComplete(record('complete'));
      });
      events.push('resolved');
      await hooksDrained();

      expect(events).toEqual(['resolved', 'commit', 'complete']);
    },
  );

  scenario(
    'H03',
    'an async hook is not awaited: the call resolves before its work finishes',
    change('§7', 'awaited by default; per-hook background option keeps the old timing'),
    async () => {
      const { events } = createRecorder();

      await runInTransaction(async () => {
        // biome-ignore lint/nursery/noMisusedPromises: 0.6 runs async hooks without awaiting them
        runOnTransactionCommit(async () => {
          await nextMacrotask();
          await nextMacrotask();
          events.push('hook finished');
        });
      });
      events.push('resolved');
      await hooksDrained();
      events.push('hooks drained');
      await expect.poll(() => events.length).toBe(3);

      expect(events).toEqual(['resolved', 'hooks drained', 'hook finished']);
    },
  );

  scenario(
    'H04',
    'on success: commit then complete hooks run, complete receives undefined',
    same,
    async () => {
      const events: unknown[] = [];

      await runInTransaction(async () => {
        runOnTransactionComplete((error) => events.push(['complete', error]));
        runOnTransactionRollback(() => events.push('rollback'));
        runOnTransactionCommit(() => events.push('commit'));
      });
      await hooksDrained();

      expect(events).toEqual(['commit', ['complete', undefined]]);
    },
  );

  scenario(
    'H05',
    'on failure: rollback then complete hooks run, both receive the error',
    same,
    async () => {
      const failure = new Abort();
      const events: unknown[] = [];

      await swallow(
        runInTransaction(async () => {
          runOnTransactionComplete((error) => events.push(['complete', error]));
          runOnTransactionCommit(() => events.push('commit'));
          runOnTransactionRollback((error) => events.push(['rollback', error]));
          throw failure;
        }),
      );
      await hooksDrained();

      expect(events).toEqual([
        ['rollback', failure],
        ['complete', failure],
      ]);
    },
  );

  scenario('H06', 'hooks of one phase run in registration order', same, async () => {
    const { events, record } = createRecorder();

    await runInTransaction(async () => {
      runOnTransactionCommit(record('first'));
      runOnTransactionCommit(record('second'));
      runOnTransactionCommit(record('third'));
    });
    await hooksDrained();

    expect(events).toEqual(['first', 'second', 'third']);
  });

  scenario('H07', 'a transaction without queries still runs its commit hook', same, async () => {
    const { events, record } = createRecorder();

    await runInTransaction(async () => {
      runOnTransactionCommit(record('commit'));
    });
    await hooksDrained();

    expect(events).toEqual(['commit']);
  });

  scenario(
    'H08',
    'registering a hook outside any transaction throws synchronously',
    same,
    async () => {
      expect(() => runOnTransactionCommit(() => undefined)).toThrow(/No hook manager found/);
    },
  );

  scenario(
    'H09',
    'a query in a commit hook runs outside the finished transaction and autocommits',
    same,
    async () => {
      let visibleInHook: boolean | undefined;

      await runInTransaction(async () => {
        // biome-ignore lint/nursery/noMisusedPromises: 0.6 runs async hooks without awaiting them
        runOnTransactionCommit(async () => {
          await ledger.write('from hook');
          visibleInHook = await ledger.isCommitted('from hook');
        });
      });
      await hooksDrained();

      await expect.poll(() => visibleInHook).toBe(true);
    },
  );
});

describe('hook errors', () => {
  scenario(
    'H10',
    'a throwing commit hook surfaces as an uncaught exception; the call has already resolved',
    change('§7', 'the error goes to onHookError (default: log); the call is unaffected'),
    async () => {
      const failure = new Abort();
      let outcome: unknown;

      const uncaught = await captureProcessErrors('uncaughtException', async () => {
        outcome = await runInTransaction(async () => {
          runOnTransactionCommit(() => {
            throw failure;
          });
          return 'done';
        });
        await hooksDrained();
      });

      expect(outcome).toBe('done');
      expect(uncaught).toEqual([failure]);
    },
  );

  scenario(
    'H11',
    'a rejecting async commit hook surfaces as an unhandled rejection',
    change('§7', 'the error goes to onHookError (default: log); the call is unaffected'),
    async () => {
      const failure = new Abort();

      const unhandled = await captureProcessErrors('unhandledRejection', async () => {
        await runInTransaction(async () => {
          // biome-ignore lint/nursery/noMisusedPromises: 0.6 runs async hooks without awaiting them
          runOnTransactionCommit(async () => {
            throw failure;
          });
        });
        await hooksDrained();
        await hooksDrained();
      });

      expect(unhandled).toEqual([failure]);
    },
  );

  scenario(
    'H12',
    'a throwing commit hook stops the hooks registered after it',
    change('§7', 'every hook runs; each error goes to onHookError'),
    async () => {
      const { events, record } = createRecorder();

      await captureProcessErrors('uncaughtException', async () => {
        await runInTransaction(async () => {
          runOnTransactionCommit(() => {
            throw new Abort();
          });
          runOnTransactionCommit(record('second commit hook'));
          runOnTransactionComplete(record('complete'));
        });
        await hooksDrained();
      });

      expect(events).toEqual([]);
    },
  );
});

describe('hooks across propagation', () => {
  scenario(
    'H13',
    'hooks registered by a REQUIRED inner call run with the outer transaction',
    same,
    async () => {
      const { events, record, registerAll } = createRecorder();

      await runInTransaction(async () => {
        runOnTransactionCommit(record('outer:commit'));
        await runInTransaction(async () => registerAll('inner'));
        events.push('inner returned');
      });
      await hooksDrained();

      expect(events).toEqual(['inner returned', 'outer:commit', 'inner:commit', 'inner:complete']);
    },
  );

  scenario(
    'H14',
    "a REQUIRES_NEW inner call's hooks run after its own commit, while the outer is still open",
    change('§7', 'run after the outermost call has finished and released every connection'),
    async () => {
      const { events, registerAll } = createRecorder();

      await runInTransaction(async () => {
        registerAll('outer');
        await runInTransaction(async () => registerAll('inner'), {
          propagation: Propagation.REQUIRES_NEW,
        });
        await hooksDrained();
        events.push('outer still running');
      });
      await hooksDrained();

      expect(events).toEqual([
        'inner:commit',
        'inner:complete',
        'outer still running',
        'outer:commit',
        'outer:complete',
      ]);
    },
  );

  scenario(
    'H15',
    'a REQUIRES_NEW inner commit hook runs even when the outer later rolls back',
    same,
    async () => {
      const { events, registerAll } = createRecorder();

      await swallow(
        runInTransaction(async () => {
          registerAll('outer');
          await runInTransaction(async () => registerAll('inner'), {
            propagation: Propagation.REQUIRES_NEW,
          });
          throw new Abort();
        }),
      );
      await hooksDrained();

      expect(events.sort()).toEqual(
        ['inner:commit', 'inner:complete', 'outer:rollback', 'outer:complete'].sort(),
      );
    },
  );

  scenario(
    'H16',
    "a NESTED inner call's commit hook runs even when the outer later rolls back",
    change(
      '§6/§7',
      'the savepoint rolls back with the outer: the inner afterRollback runs instead',
    ),
    async () => {
      const { events, registerAll } = createRecorder();

      await swallow(
        runInTransaction(async () => {
          await runInTransaction(async () => registerAll('inner'), {
            propagation: Propagation.NESTED,
          });
          throw new Abort();
        }),
      );
      await hooksDrained();

      expect(events).toEqual(['inner:commit', 'inner:complete']);
    },
  );

  scenario(
    'H17',
    "a failed NESTED inner call runs its rollback hook; the outer's commit hook runs too",
    same,
    async () => {
      const { events, registerAll } = createRecorder();

      await runInTransaction(async () => {
        registerAll('outer');
        await swallow(
          runInTransaction(
            async () => {
              registerAll('inner');
              throw new Abort();
            },
            { propagation: Propagation.NESTED },
          ),
        );
      });
      await hooksDrained();

      expect(events).toEqual([
        'inner:rollback',
        'inner:complete',
        'outer:commit',
        'outer:complete',
      ]);
    },
  );

  scenario(
    'H18',
    "a failed REQUIRED inner call whose error is caught: its commit hook runs with the outer's",
    change('§6', 'rollback-only: rollback hooks run and the outer call rejects'),
    async () => {
      const { events, registerAll } = createRecorder();

      await runInTransaction(async () => {
        await swallow(
          runInTransaction(async () => {
            registerAll('inner');
            throw new Abort();
          }),
        );
      });
      await hooksDrained();

      expect(events).toEqual(['inner:commit', 'inner:complete']);
    },
  );

  scenario(
    'H19',
    'commit hooks run after Postgres silently rolled back an aborted transaction',
    change('§6', 'rollback-only: rollback hooks run and the outer call rejects'),
    async () => {
      const { events, registerAll } = createRecorder();

      await runInTransaction(async () => {
        registerAll('outer');
        await ledger.write('outer');
        await swallow(runInTransaction(() => failWithDatabaseError(ledger)));
      });
      await hooksDrained();

      expect(events).toEqual(['outer:commit', 'outer:complete']);
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'H20',
    'SUPPORTS without a transaction still runs commit hooks on success',
    open('do hooks registered in a non-transactional scope run, throw, or run immediately?'),
    async () => {
      const { events, registerAll } = createRecorder();

      await runInTransaction(async () => registerAll('supports'), {
        propagation: Propagation.SUPPORTS,
      });
      await hooksDrained();

      expect(events).toEqual(['supports:commit', 'supports:complete']);
    },
  );

  scenario(
    'H21',
    'NOT_SUPPORTED inside a transaction runs its own hooks when it returns, before the outer commits',
    open(
      'do hooks in a suspended scope attach to the outer transaction or to the suspended scope?',
    ),
    async () => {
      const { events, registerAll } = createRecorder();

      await runInTransaction(async () => {
        registerAll('outer');
        await runInTransaction(async () => registerAll('suspended'), {
          propagation: Propagation.NOT_SUPPORTED,
        });
        await hooksDrained();
        events.push('outer still running');
      });
      await hooksDrained();

      expect(events).toEqual([
        'suspended:commit',
        'suspended:complete',
        'outer still running',
        'outer:commit',
        'outer:complete',
      ]);
    },
  );
});

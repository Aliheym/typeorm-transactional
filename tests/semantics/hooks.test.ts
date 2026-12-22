import { describe, expect } from 'vitest';

import { added, change, same, scenario } from './support/intent';
import { captureProcessErrors, nextMacrotask } from './support/latch';
import { useLedger } from './support/ledger';
import { Abort, expectUnexpectedRollback, runWith, swallow } from './support/outcomes';
import { byVersion, forVersion, subject } from './support/subject';

const { runInTransaction, beforeCommit, afterCommit, afterRollback, afterCompletion } = subject;

const ledger = useLedger();

const createRecorder = () => {
  const events: string[] = [];
  const record = (event: string) => () => {
    events.push(event);
  };
  const registerAll = (scope: string) => {
    afterCommit(record(`${scope}:commit`));
    afterRollback(record(`${scope}:rollback`));
    afterCompletion(record(`${scope}:complete`));
  };
  return { events, record, registerAll };
};

const hooksDrained = nextMacrotask;

describe('hooks of a single transaction', () => {
  scenario('H01', 'the commit hook runs after the data is committed', same, async () => {
    let committedInHook: boolean | undefined;

    await runInTransaction(async () => {
      await ledger.write('a');
      afterCommit(async () => {
        committedInHook = await ledger.isCommitted('a');
      });
    });
    await hooksDrained();
    await expect.poll(() => committedInHook).toBe(true);
  });

  scenario(
    'H02',
    'when hooks run relative to the call resolving',
    change('§7', '0.6 runs them after the caller has moved on; 1.0 awaits them before resolving'),
    async () => {
      const { events, record } = createRecorder();

      await runInTransaction(async () => {
        afterCommit(record('commit'));
        afterCompletion(record('complete'));
      });
      events.push('resolved');
      await hooksDrained();

      expect(events).toEqual(
        byVersion({
          '0.6': ['resolved', 'commit', 'complete'],
          '1.0': ['commit', 'complete', 'resolved'],
        }),
      );
    },
  );

  scenario(
    'H03',
    'an async commit hook that takes a while',
    change(
      '§7',
      '0.6 does not await it; 1.0 awaits it (afterCommit(fn, { background: true }) keeps the old timing)',
    ),
    async () => {
      const { events } = createRecorder();

      await runInTransaction(async () => {
        afterCommit(async () => {
          await nextMacrotask();
          await nextMacrotask();
          events.push('hook finished');
        });
      });
      events.push('resolved');
      await hooksDrained();
      events.push('hooks drained');
      await expect.poll(() => events.length).toBe(3);

      expect(events).toEqual(
        byVersion({
          '0.6': ['resolved', 'hooks drained', 'hook finished'],
          '1.0': ['hook finished', 'resolved', 'hooks drained'],
        }),
      );
    },
  );

  scenario(
    'H04',
    'on success: commit then complete hooks run, complete receives undefined',
    same,
    async () => {
      const events: unknown[] = [];

      await runInTransaction(async () => {
        afterCompletion((error) => events.push(['complete', error]));
        afterRollback(() => events.push('rollback'));
        afterCommit(() => events.push('commit'));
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
          afterCompletion((error) => events.push(['complete', error]));
          afterCommit(() => events.push('commit'));
          afterRollback((error) => events.push(['rollback', error]));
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
      afterCommit(record('first'));
      afterCommit(record('second'));
      afterCommit(record('third'));
    });
    await hooksDrained();

    expect(events).toEqual(['first', 'second', 'third']);
  });

  scenario('H07', 'a transaction without queries still runs its commit hook', same, async () => {
    const { events, record } = createRecorder();

    await runInTransaction(async () => {
      afterCommit(record('commit'));
    });
    await hooksDrained();

    expect(events).toEqual(['commit']);
  });

  scenario(
    'H08',
    'registering a hook outside any transaction throws synchronously',
    same,
    async () => {
      expect(() => afterCommit(() => undefined)).toThrow();
    },
  );

  scenario(
    'H09',
    'a query in a commit hook runs outside the finished transaction and autocommits',
    same,
    async () => {
      let visibleInHook: boolean | undefined;

      await runInTransaction(async () => {
        afterCommit(async () => {
          await ledger.write('from hook');
          visibleInHook = await ledger.isCommitted('from hook');
        });
      });
      await hooksDrained();

      await expect.poll(() => visibleInHook).toBe(true);
    },
  );

  scenario(
    'H10',
    'beforeCommit runs inside the transaction; a throw rolls back and rejects',
    added('§7'),
    async () => {
      const failure = new Abort();
      const { events, registerAll } = createRecorder();

      const committed = runInTransaction(async () => {
        beforeCommit(() => ledger.write('before commit'));
      });
      const failed = runInTransaction(async () => {
        registerAll('failed');
        await ledger.write('failed');
        beforeCommit(() => {
          throw failure;
        });
      });

      await Promise.all([
        expect(committed).resolves.toBeUndefined(),
        expect(failed).rejects.toBe(failure),
      ]);
      expect(events).toEqual(['failed:rollback', 'failed:complete']);
      expect(await ledger.committedLabels()).toEqual(['before commit']);
    },
  );

  scenario('H11', 'a background commit hook is not awaited', added('§7'), async () => {
    const { events } = createRecorder();

    await runInTransaction(async () => {
      afterCommit(
        async () => {
          await nextMacrotask();
          events.push('background hook finished');
        },
        { background: true },
      );
    });
    events.push('resolved');
    await expect.poll(() => events.length).toBe(2);

    expect(events).toEqual(['resolved', 'background hook finished']);
  });
});

describe('hook errors', () => {
  scenario(
    'H12',
    'a commit hook throws synchronously',
    change(
      '§7',
      '0.6 raises an uncaught exception after the call resolved; 1.0 passes it to onHookError and resolves',
    ),
    async () => {
      const failure = new Abort();
      let outcome: unknown;

      const uncaught = await captureProcessErrors('uncaughtException', async () => {
        outcome = await runInTransaction(async () => {
          afterCommit(() => {
            throw failure;
          });
          return 'done';
        });
        await hooksDrained();
      });

      expect(outcome).toBe('done');
      expect(uncaught).toEqual(byVersion({ '0.6': [failure], '1.0': [] }));
    },
  );

  scenario(
    'H13',
    'an async commit hook rejects',
    change('§7', '0.6 raises an unhandled rejection; 1.0 passes it to onHookError'),
    async () => {
      const failure = new Abort();

      const unhandled = await captureProcessErrors('unhandledRejection', async () => {
        await runInTransaction(async () => {
          afterCommit(async () => {
            throw failure;
          });
        });
        await hooksDrained();
        await hooksDrained();
      });

      expect(unhandled).toEqual(byVersion({ '0.6': [failure], '1.0': [] }));
    },
  );

  scenario('H14', 'hooks registered after a throwing commit hook still run', same, async () => {
    const { events, record } = createRecorder();

    await captureProcessErrors('uncaughtException', async () => {
      await runInTransaction(async () => {
        afterCommit(() => {
          throw new Abort();
        });
        afterCommit(record('second commit hook'));
        afterCompletion(record('complete'));
      });
      await hooksDrained();
    });

    expect(events).toEqual(['second commit hook', 'complete']);
  });

  scenario(
    'H24',
    'onHookError receives the error of a failing commit hook',
    added('§7'),
    async () => {
      const failure = new Abort();
      const reported: unknown[] = [];

      const outcome = await runInTransaction(
        async () => {
          afterCommit(() => {
            throw failure;
          });
          return 'done';
        },
        { onHookError: (error) => reported.push(error) },
      );
      await hooksDrained();

      expect(outcome).toBe('done');
      expect(reported).toEqual([failure]);
    },
  );
});

describe('hooks registered too late', () => {
  scenario(
    'H32',
    'a hook registered by fire-and-forget work after the transaction finished throws instead of being dropped',
    added('§7'),
    async () => {
      let lateRegistration: Promise<unknown> | undefined;
      const caught = (error: unknown) => error;

      await runInTransaction(async () => {
        lateRegistration = nextMacrotask()
          .then(() => afterCommit(() => undefined))
          .catch(caught);
      });

      expect(await lateRegistration).toMatchObject({
        code: 'TRANSACTIONAL_ALREADY_FINISHED',
      });
    },
  );

  scenario(
    'H33',
    'a hook registered after a nested call finished throws instead of being dropped',
    added('§7'),
    async () => {
      let lateRegistration: Promise<unknown> | undefined;
      const caught = (error: unknown) => error;

      await runInTransaction(async () => {
        await runInTransaction(
          async () => {
            lateRegistration = nextMacrotask()
              .then(() => afterCommit(() => undefined))
              .catch(caught);
          },
          { propagation: 'nested' },
        );
        await nextMacrotask();
      });

      expect(await lateRegistration).toMatchObject({
        code: 'TRANSACTIONAL_ALREADY_FINISHED',
      });
    },
  );
  scenario(
    'H34',
    'a transaction started by work that outlives a nested call runs its own hooks',
    added('§7'),
    async () => {
      let lateCall: Promise<unknown> | undefined;
      let committed = false;

      await runInTransaction(async () => {
        await runInTransaction(
          async () => {
            lateCall = nextMacrotask().then(() =>
              runInTransaction(async () => {
                afterCommit(() => {
                  committed = true;
                });
              }),
            );
          },
          { propagation: 'nested' },
        );
        await nextMacrotask();
        await lateCall;
      });

      expect(committed).toBe(true);
    },
  );
});

describe('beforeCommit vetoes', () => {
  scenario(
    'H26',
    'a throwing beforeCommit hook rolls back even when noRollbackFor matches its error',
    added('§7'),
    async () => {
      const veto = new Abort();

      const outcome = runInTransaction(
        async () => {
          await ledger.write('vetoed');
          beforeCommit(() => {
            throw veto;
          });
        },
        { noRollbackFor: [Abort] },
      );

      await expect(outcome).rejects.toBe(veto);
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'H27',
    'a beforeCommit hook whose own inner call fails and is caught still rolls the transaction back',
    added('§7'),
    async () => {
      const { events, registerAll } = createRecorder();

      const outcome = runInTransaction(async () => {
        registerAll('outer');
        await ledger.write('outer');
        beforeCommit(() => swallow(runInTransaction(() => ledger.failWithDatabaseError())));
      });

      await expectUnexpectedRollback(outcome);
      await hooksDrained();

      expect(events).toEqual(['outer:rollback', 'outer:complete']);
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );
});

describe('beforeCommit with noRollbackFor and onHookError', () => {
  scenario(
    'H30',
    'an error matched by noRollbackFor still runs beforeCommit before the commit',
    added('§7'),
    async () => {
      const { events, record } = createRecorder();
      const failure = new Abort();

      const outcome = runInTransaction(
        async () => {
          beforeCommit(record('before'));
          afterCommit(record('commit'));
          await ledger.write('kept');
          throw failure;
        },
        { noRollbackFor: [Abort] },
      );

      await expect(outcome).rejects.toBe(failure);
      await hooksDrained();

      expect(events).toEqual(['before', 'commit']);
      expect(await ledger.committedLabels()).toEqual(['kept']);
    },
  );

  scenario(
    'H35',
    'rejectOnHookError rejects after the hooks have run, and the data stays committed',
    added('§7'),
    async () => {
      const failure = new Abort();
      const { events, record } = createRecorder();

      const outcome = runInTransaction(
        async () => {
          await ledger.write('a');
          afterCommit(() => {
            throw failure;
          });
          afterCommit(record('second hook'));
        },
        { rejectOnHookError: true },
      );

      await expect(outcome).rejects.toMatchObject({ errors: [failure] });
      expect(events).toEqual(['second hook']);
      expect(await ledger.committedLabels()).toEqual(['a']);
    },
  );

  scenario('H31', 'an onHookError that throws does not reject the call', added('§7'), async () => {
    const outcome = await runInTransaction(
      async () => {
        afterCommit(() => {
          throw new Abort();
        });
        return 'done';
      },
      {
        onHookError: () => {
          throw new Abort();
        },
      },
    );

    expect(outcome).toBe('done');
  });
});

describe('hooks across propagation', () => {
  scenario(
    'H15',
    'hooks registered by a REQUIRED inner call run with the outer transaction',
    same,
    async () => {
      const { events, record, registerAll } = createRecorder();

      await runInTransaction(async () => {
        afterCommit(record('outer:commit'));
        await runInTransaction(async () => registerAll('inner'));
        events.push('inner returned');
      });
      await hooksDrained();

      expect(events).toEqual(['inner returned', 'outer:commit', 'inner:commit', 'inner:complete']);
    },
  );

  scenario(
    'H16',
    "a REQUIRES_NEW inner call's hooks run at its own commit, while the outer is still open",
    same,
    async () => {
      const { events, registerAll } = createRecorder();

      await runInTransaction(async () => {
        registerAll('outer');
        await runWith('requiresNew', async () => registerAll('inner'));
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
    'H17',
    'a REQUIRES_NEW inner commit hook runs even when the outer later rolls back',
    same,
    async () => {
      const { events, registerAll } = createRecorder();

      await swallow(
        runInTransaction(async () => {
          registerAll('outer');
          await runWith('requiresNew', async () => registerAll('inner'));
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
    'H18',
    "a NESTED inner call's hooks when the outer later rolls back",
    change(
      '§6/§7',
      '0.6 runs its commit hook (committed on its own); 1.0 rolls the savepoint back with the outer and runs its rollback hook',
      { compat: '1.0' },
    ),
    async () => {
      const { events, registerAll } = createRecorder();

      await swallow(
        runInTransaction(async () => {
          await runWith('nested', async () => registerAll('inner'));
          throw new Abort();
        }),
      );
      await hooksDrained();

      expect(events).toEqual(
        byVersion({
          '0.6': ['inner:commit', 'inner:complete'],
          '1.0': ['inner:rollback', 'inner:complete'],
        }),
      );
    },
  );

  scenario(
    'H19',
    "a failed NESTED inner call runs its rollback hook; the outer's commit hook runs too",
    same,
    async () => {
      const { events, registerAll } = createRecorder();

      await runInTransaction(async () => {
        registerAll('outer');
        await swallow(
          runWith('nested', async () => {
            registerAll('inner');
            throw new Abort();
          }),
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
    'H25',
    'a failed NESTED inner call skips its beforeCommit hook; the outer commits',
    added('§7'),
    async () => {
      const { events, record } = createRecorder();

      await runInTransaction(async () => {
        beforeCommit(record('outer:before'));
        await swallow(
          runWith('nested', async () => {
            beforeCommit(record('inner:before'));
            await ledger.write('inner');
            throw new Abort();
          }),
        );
        await ledger.write('outer');
      });

      expect(events).toEqual(['outer:before']);
      expect(await ledger.committedLabels()).toEqual(['outer']);
    },
  );

  scenario(
    'H28',
    "a REQUIRES_NEW inner call's commit hook writes outside the outer transaction",
    added('§7'),
    async () => {
      await swallow(
        runInTransaction(async () => {
          await runWith('requiresNew', async () => {
            afterCommit(() => ledger.write('written by hook'));
          });
          throw new Abort();
        }),
      );

      expect(await ledger.committedLabels()).toEqual(['written by hook']);
    },
  );

  scenario(
    'H29',
    'a NESTED call that returns but whose savepoint cannot be released runs its rollback hooks',
    added('§7'),
    async () => {
      const { events, registerAll } = createRecorder();

      await swallow(
        runInTransaction(async () => {
          await runWith('nested', async () => {
            registerAll('inner');
            await swallow(ledger.failWithDatabaseError());
          });
        }),
      );
      await hooksDrained();

      expect(events).toEqual(['inner:rollback', 'inner:complete']);
    },
    { onlyOn: 'abortsTransactionOnStatementError' },
  );

  scenario(
    'H20',
    "a failed REQUIRED inner call's hooks when the outer catches the error",
    change(
      '§6',
      '0.6 runs its commit hook with the outer commit; 1.0 marks rollback-only, runs rollback hooks and rejects',
    ),
    async () => {
      const { events, registerAll } = createRecorder();
      const inner = new Abort();

      const outcome = runInTransaction(async () => {
        await swallow(
          runInTransaction(async () => {
            registerAll('inner');
            throw inner;
          }),
        );
      });

      await forVersion({
        '0.6': () => expect(outcome).resolves.toBeUndefined(),
        '1.0': () => expectUnexpectedRollback(outcome, inner),
      });
      await hooksDrained();

      expect(events).toEqual(
        byVersion({
          '0.6': ['inner:commit', 'inner:complete'],
          '1.0': ['inner:rollback', 'inner:complete'],
        }),
      );
    },
  );

  scenario(
    'H21',
    'hooks after Postgres silently rolled back an aborted transaction',
    change(
      '§6',
      '0.6 runs commit hooks though nothing was committed; 1.0 runs rollback hooks and rejects with UnexpectedRollbackError',
    ),
    async () => {
      const { events, registerAll } = createRecorder();

      const outcome = runInTransaction(async () => {
        registerAll('outer');
        await ledger.write('outer');
        await swallow(runInTransaction(() => ledger.failWithDatabaseError()));
      });

      await forVersion({
        '0.6': () => expect(outcome).resolves.toBeUndefined(),
        '1.0': () => expectUnexpectedRollback(outcome),
      });
      await hooksDrained();

      expect(events).toEqual(
        byVersion({
          '0.6': ['outer:commit', 'outer:complete'],
          '1.0': ['outer:rollback', 'outer:complete'],
        }),
      );
      expect(await ledger.committedLabels()).toEqual([]);
    },
    { onlyOn: 'abortsTransactionOnStatementError' },
  );

  scenario(
    'H22',
    'SUPPORTS without a transaction still runs commit hooks on success',
    added('§7'),
    async () => {
      const { events, registerAll } = createRecorder();

      await runWith('supports', async () => registerAll('supports'));
      await hooksDrained();

      expect(events).toEqual(['supports:commit', 'supports:complete']);
    },
  );

  scenario(
    'H23',
    'NOT_SUPPORTED inside a transaction runs its own hooks when it returns, before the outer commits',
    added('§7'),
    async () => {
      const { events, registerAll } = createRecorder();

      await runInTransaction(async () => {
        registerAll('outer');
        await runWith('notSupported', async () => registerAll('suspended'));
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

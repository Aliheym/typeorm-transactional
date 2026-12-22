import { describe, expect } from 'vitest';

import { added, change, same, scenario } from './support/intent';
import { useLedger } from './support/ledger';
import { Abort, expectToAbort, expectTransactionalError, runWith } from './support/outcomes';
import { byVersion, subject } from './support/subject';

const { runInTransaction } = subject;

const ledger = useLedger();

const writeAndCheckVisibleOutside = async (label: string) => {
  await ledger.write(label);
  return ledger.isCommitted(label);
};

describe('propagation without an outer transaction', () => {
  scenario('P01', 'REQUIRED starts a transaction that commits on success', same, async () => {
    const visibleInside = await runInTransaction(() => writeAndCheckVisibleOutside('a'));

    expect(visibleInside).toBe(false);
    expect(await ledger.committedLabels()).toEqual(['a']);
  });

  scenario(
    'P02',
    'REQUIRED rolls back and rejects with the same error on failure',
    same,
    async () => {
      const failure = new Abort();

      const outcome = runInTransaction(async () => {
        await ledger.write('a');
        throw failure;
      });

      await expect(outcome).rejects.toBe(failure);
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario('P03', 'SUPPORTS runs without a transaction', same, async () => {
    const outcome = runWith('supports', async () => {
      expect(await writeAndCheckVisibleOutside('a')).toBe(true);
      throw new Abort();
    });

    await expect(outcome).rejects.toBeInstanceOf(Abort);
    expect(await ledger.committedLabels()).toEqual(['a']);
  });

  scenario(
    'P04',
    'MANDATORY rejects with a TransactionalError and never runs the function',
    same,
    async () => {
      let ran = false;

      await expectTransactionalError(
        runWith('mandatory', async () => {
          ran = true;
        }),
      );
      expect(ran).toBe(false);
    },
  );

  scenario('P05', 'NEVER runs without a transaction', same, async () => {
    expect(await runWith('never', () => writeAndCheckVisibleOutside('a'))).toBe(true);
  });

  scenario('P06', 'NOT_SUPPORTED runs without a transaction', same, async () => {
    expect(await runWith('notSupported', () => writeAndCheckVisibleOutside('a'))).toBe(true);
  });

  scenario('P07', 'REQUIRES_NEW starts a transaction', same, async () => {
    expect(await runWith('requiresNew', () => writeAndCheckVisibleOutside('a'))).toBe(false);
    expect(await ledger.committedLabels()).toEqual(['a']);
  });

  scenario('P08', 'NESTED starts a transaction, like REQUIRED', same, async () => {
    const outcome = runWith('nested', async () => {
      expect(await writeAndCheckVisibleOutside('a')).toBe(false);
      throw new Abort();
    });

    await expect(outcome).rejects.toBeInstanceOf(Abort);
    expect(await ledger.committedLabels()).toEqual([]);
  });

  scenario('P09', 'resolves with the return value of the function', same, async () => {
    expect(await runInTransaction(async () => 42)).toBe(42);
  });

  scenario(
    'P10',
    'a synchronous throw becomes a rejection, not a synchronous throw',
    same,
    async () => {
      const failure = new Abort();
      let outcome: Promise<unknown> | undefined;

      expect(() => {
        outcome = runInTransaction(() => {
          throw failure;
        });
      }).not.toThrow();
      await expect(outcome).rejects.toBe(failure);
    },
  );

  scenario('P11', 'a rejected non-Error value is passed through unchanged', same, async () => {
    const outcome = runInTransaction(async () => {
      await ledger.write('a');
      throw 'plain string';
    });

    await expect(outcome).rejects.toBe('plain string');
    expect(await ledger.committedLabels()).toEqual([]);
  });

  scenario('P12', 'code after the call runs outside any transaction', same, async () => {
    await runInTransaction(() => ledger.write('a'));

    expect(await writeAndCheckVisibleOutside('b')).toBe(true);
  });
});

describe('propagation inside an outer REQUIRED transaction', () => {
  const insideOuterThatAborts = (inner: () => Promise<unknown>) =>
    expectToAbort(async () => {
      await ledger.write('outer');
      await inner();
    });

  scenario('P13', 'REQUIRED joins the outer transaction', same, async () => {
    await insideOuterThatAborts(() =>
      runWith('required', async () => {
        expect(await writeAndCheckVisibleOutside('inner')).toBe(false);
      }),
    );

    expect(await ledger.committedLabels()).toEqual([]);
  });

  scenario('P14', 'SUPPORTS joins the outer transaction', same, async () => {
    await insideOuterThatAborts(() => runWith('supports', () => ledger.write('inner')));

    expect(await ledger.committedLabels()).toEqual([]);
  });

  scenario('P15', 'MANDATORY joins the outer transaction', same, async () => {
    await insideOuterThatAborts(() => runWith('mandatory', () => ledger.write('inner')));

    expect(await ledger.committedLabels()).toEqual([]);
  });

  scenario(
    'P16',
    'NEVER rejects with a TransactionalError and never runs the function',
    same,
    async () => {
      let ran = false;

      await runInTransaction(() =>
        expectTransactionalError(
          runWith('never', async () => {
            ran = true;
          }),
        ),
      );

      expect(ran).toBe(false);
    },
  );

  scenario(
    'P17',
    'NOT_SUPPORTED suspends the outer transaction: its writes autocommit and survive the outer rollback',
    same,
    async () => {
      await insideOuterThatAborts(() =>
        runWith('notSupported', async () => {
          expect(await writeAndCheckVisibleOutside('inner')).toBe(true);
        }),
      );

      expect(await ledger.committedLabels()).toEqual(['inner']);
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'P18',
    'the outer transaction resumes after a NOT_SUPPORTED call',
    same,
    async () => {
      await insideOuterThatAborts(async () => {
        await runWith('notSupported', () => ledger.write('suspended'));
        expect(await writeAndCheckVisibleOutside('resumed')).toBe(false);
      });

      expect(await ledger.committedLabels()).toEqual(['suspended']);
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'P19',
    'REQUIRES_NEW runs in its own transaction that commits before the outer one ends',
    same,
    async () => {
      await insideOuterThatAborts(async () => {
        await runWith('requiresNew', async () => {
          expect(await writeAndCheckVisibleOutside('inner')).toBe(false);
        });
        expect(await ledger.isCommitted('inner')).toBe(true);
      });

      expect(await ledger.committedLabels()).toEqual(['inner']);
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'P20',
    'NESTED inner call succeeds, then the outer rolls back',
    change(
      '§6',
      '0.6 commits the inner on its own; 1.0 uses a savepoint, so the inner rolls back with the outer',
      { compat: '1.0' },
    ),
    async () => {
      await insideOuterThatAborts(async () => {
        await runWith('nested', () => ledger.write('inner'));
        expect(await ledger.isCommitted('inner')).toBe(byVersion({ '0.6': true, '1.0': false }));
      });

      expect(await ledger.committedLabels()).toEqual(byVersion({ '0.6': ['inner'], '1.0': [] }));
    },
  );

  scenario(
    'P21',
    "REQUIRES_NEW does not see the outer transaction's uncommitted writes",
    same,
    async () => {
      await insideOuterThatAborts(() =>
        runWith('requiresNew', async () => {
          expect(await ledger.repository.countBy({ label: 'outer' })).toBe(0);
        }),
      );
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'P22',
    "NESTED reading the outer transaction's uncommitted writes",
    change('§6', '0.6 does not see them (own connection); 1.0 does (savepoint, same connection)', {
      compat: '1.0',
    }),
    async () => {
      await insideOuterThatAborts(() =>
        runWith('nested', async () => {
          expect(await ledger.repository.countBy({ label: 'outer' })).toBe(
            byVersion({ '0.6': 0, '1.0': 1 }),
          );
        }),
      );
    },
  );
});

describe('propagation on a database with one connection', () => {
  scenario(
    'P23',
    'queries from REQUIRES_NEW and NOT_SUPPORTED calls inside a transaction reject with SingleConnectionError, and the outer commits',
    added('§5'),
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        const requiresNew = runWith('requiresNew', () => ledger.write('requires new'));
        await expectTransactionalError(requiresNew, 'SingleConnectionError');
        const notSupported = runWith('notSupported', () => ledger.write('not supported'));
        await expectTransactionalError(notSupported, 'SingleConnectionError');
      });

      expect(await ledger.committedLabels()).toEqual(['outer']);
    },
    { notOn: 'connectionPool' },
  );
});

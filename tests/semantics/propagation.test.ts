import { describe, expect } from 'vitest';

import { useLedger } from './support/ledger';
import { change, same, scenario } from './support/intent';
import { Abort, expectToAbort, runWith } from './support/outcomes';
import { Propagation, runInTransaction, TransactionalError } from './support/subject';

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
    const outcome = runInTransaction(
      async () => {
        expect(await writeAndCheckVisibleOutside('a')).toBe(true);
        throw new Abort();
      },
      { propagation: Propagation.SUPPORTS },
    );

    await expect(outcome).rejects.toBeInstanceOf(Abort);
    expect(await ledger.committedLabels()).toEqual(['a']);
  });

  scenario(
    'P04',
    'MANDATORY rejects with TransactionalError and never runs the function',
    change('§6', 'rejects with a dedicated typed error, still a TransactionalError subclass'),
    async () => {
      let ran = false;

      const outcome = runInTransaction(
        async () => {
          ran = true;
        },
        { propagation: Propagation.MANDATORY },
      );

      await expect(outcome).rejects.toBeInstanceOf(TransactionalError);
      expect(ran).toBe(false);
    },
  );

  scenario('P05', 'NEVER runs without a transaction', same, async () => {
    const visibleInside = await runInTransaction(() => writeAndCheckVisibleOutside('a'), {
      propagation: Propagation.NEVER,
    });

    expect(visibleInside).toBe(true);
  });

  scenario('P06', 'NOT_SUPPORTED runs without a transaction', same, async () => {
    const visibleInside = await runInTransaction(() => writeAndCheckVisibleOutside('a'), {
      propagation: Propagation.NOT_SUPPORTED,
    });

    expect(visibleInside).toBe(true);
  });

  scenario('P07', 'REQUIRES_NEW starts a transaction', same, async () => {
    const visibleInside = await runInTransaction(() => writeAndCheckVisibleOutside('a'), {
      propagation: Propagation.REQUIRES_NEW,
    });

    expect(visibleInside).toBe(false);
    expect(await ledger.committedLabels()).toEqual(['a']);
  });

  scenario('P08', 'NESTED starts a transaction, like REQUIRED', same, async () => {
    const outcome = runInTransaction(
      async () => {
        expect(await writeAndCheckVisibleOutside('a')).toBe(false);
        throw new Abort();
      },
      { propagation: Propagation.NESTED },
    );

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
      runWith(Propagation.REQUIRED, async () => {
        expect(await writeAndCheckVisibleOutside('inner')).toBe(false);
      }),
    );

    expect(await ledger.committedLabels()).toEqual([]);
  });

  scenario('P14', 'SUPPORTS joins the outer transaction', same, async () => {
    await insideOuterThatAborts(() => runWith(Propagation.SUPPORTS, () => ledger.write('inner')));

    expect(await ledger.committedLabels()).toEqual([]);
  });

  scenario('P15', 'MANDATORY joins the outer transaction', same, async () => {
    await insideOuterThatAborts(() => runWith(Propagation.MANDATORY, () => ledger.write('inner')));

    expect(await ledger.committedLabels()).toEqual([]);
  });

  scenario(
    'P16',
    'NEVER rejects with TransactionalError and never runs the function',
    change('§6', 'rejects with a dedicated typed error, still a TransactionalError subclass'),
    async () => {
      let ran = false;

      await runInTransaction(async () => {
        const inner = runInTransaction(
          async () => {
            ran = true;
          },
          { propagation: Propagation.NEVER },
        );
        await expect(inner).rejects.toBeInstanceOf(TransactionalError);
      });

      expect(ran).toBe(false);
    },
  );

  scenario(
    'P17',
    'NOT_SUPPORTED suspends the outer transaction: its writes autocommit and survive the outer rollback',
    same,
    async () => {
      await insideOuterThatAborts(() =>
        runWith(Propagation.NOT_SUPPORTED, async () => {
          expect(await writeAndCheckVisibleOutside('inner')).toBe(true);
        }),
      );

      expect(await ledger.committedLabels()).toEqual(['inner']);
    },
  );

  scenario('P18', 'the outer transaction resumes after a NOT_SUPPORTED call', same, async () => {
    await insideOuterThatAborts(async () => {
      await runWith(Propagation.NOT_SUPPORTED, () => ledger.write('suspended'));
      expect(await writeAndCheckVisibleOutside('resumed')).toBe(false);
    });

    expect(await ledger.committedLabels()).toEqual(['suspended']);
  });

  scenario(
    'P19',
    'REQUIRES_NEW runs in its own transaction that commits before the outer one ends',
    same,
    async () => {
      await insideOuterThatAborts(async () => {
        await runWith(Propagation.REQUIRES_NEW, async () => {
          expect(await writeAndCheckVisibleOutside('inner')).toBe(false);
        });
        expect(await ledger.isCommitted('inner')).toBe(true);
      });

      expect(await ledger.committedLabels()).toEqual(['inner']);
    },
  );

  scenario(
    'P20',
    'NESTED runs in its own transaction that commits before the outer one ends',
    change('§6', 'savepoint in the outer transaction: inner writes roll back with the outer'),
    async () => {
      await insideOuterThatAborts(async () => {
        await runWith(Propagation.NESTED, () => ledger.write('inner'));
        expect(await ledger.isCommitted('inner')).toBe(true);
      });

      expect(await ledger.committedLabels()).toEqual(['inner']);
    },
  );

  scenario(
    'P21',
    "REQUIRES_NEW does not see the outer transaction's uncommitted writes",
    same,
    async () => {
      await insideOuterThatAborts(() =>
        runWith(Propagation.REQUIRES_NEW, async () => {
          expect(await ledger.repository.countBy({ label: 'outer' })).toBe(0);
        }),
      );
    },
  );

  scenario(
    'P22',
    "NESTED does not see the outer transaction's uncommitted writes",
    change('§6', 'savepoint on the same connection: sees the outer writes'),
    async () => {
      await insideOuterThatAborts(() =>
        runWith(Propagation.NESTED, async () => {
          expect(await ledger.repository.countBy({ label: 'outer' })).toBe(0);
        }),
      );
    },
  );
});

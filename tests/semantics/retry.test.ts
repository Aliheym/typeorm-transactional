import { afterEach, describe, expect } from 'vitest';

import { database } from './support/database';
import { relabel, startDeadlockOpponent } from './support/deadlock';
import { added, scenario } from './support/intent';
import { createBarrier } from './support/latch';
import { failAfterNextTransactionCommit, SubscriberFailure, useLedger } from './support/ledger';
import { Abort, swallow } from './support/outcomes';
import { subject } from './support/subject';

const { runInTransaction, beforeCommit, afterCommit, afterRollback, afterCompletion } = subject;

const ledger = useLedger();

const onAbort = (attempts: number) => ({
  attempts,
  delay: 0,
  on: (error: unknown) => error instanceof Abort,
});

const failingUntilAttempt = (successful: number) => {
  let attempts = 0;

  return {
    get attempts() {
      return attempts;
    },
    run: async () => {
      attempts += 1;
      await ledger.write(`attempt ${attempts}`);
      if (attempts < successful) throw new Abort();

      return attempts;
    },
  };
};

const neverSucceeds = Number.POSITIVE_INFINITY;

const loseADeadlockOnTheFirstAttempt = async () => {
  const opponent = await startDeadlockOpponent(ledger);
  let attempts = 0;

  return async (whenLost: (error: unknown) => unknown) => {
    attempts += 1;
    if (attempts > 1) return relabel(ledger.dataSource, 'x', 'x after a retry');

    const error = await opponent.loseDeadlockInside();
    await opponent.end();

    expect(error).toSatisfy(database.errors.isDeadlock);
    return whenLost(error);
  };
};

type Lose = () => Promise<unknown>;

const inTheCallItself = (lose: Lose) => lose();

const expectRetryAfterADeadlock = async (
  whenLost: (error: unknown) => unknown,
  runInside: (lose: Lose) => Promise<unknown> = inTheCallItself,
) => {
  const body = await loseADeadlockOnTheFirstAttempt();

  await runInTransaction(() => runInside(() => body(whenLost)), { retry: 2 });

  expect(await ledger.committedLabels()).toEqual(['x after a retry', 'y']);
};

const rethrow = (error: unknown) => {
  throw error;
};

describe('retrying after a transaction conflict', () => {
  scenario(
    'R01',
    'the loser of a deadlock runs again and commits',
    added('§11'),
    async () => {
      await expectRetryAfterADeadlock(rethrow);
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'R02',
    'a call that caught the deadlock runs again too, since its transaction was lost',
    added('§11'),
    async () => {
      await expectRetryAfterADeadlock(() => 'carried on');
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'R03',
    'two serializable calls that append to the same list both commit',
    added('§11'),
    async () => {
      const bothHaveRead = createBarrier(2);
      const append = (name: string) => async () => {
        const count = await ledger.repository.count();
        if (count === 0) await bothHaveRead();
        await ledger.write(`${name} ${count + 1}`);
      };
      const untilTheOtherCommitEnds = { attempts: 100, delay: 50 };
      const options = {
        isolationLevel: 'serializable',
        retry: untilTheOtherCommitEnds,
      } as const;

      await Promise.all([
        runInTransaction(append('a'), options),
        runInTransaction(append('b'), options),
      ]);

      const positions = (await ledger.committedLabels()).map((label) => label.split(' ')[1]);
      expect(positions.toSorted()).toEqual(['1', '2']);
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'R29',
    'a row that changed since it was read, as MariaDB reports a snapshot conflict, runs the call again',
    added('§11'),
    async () => {
      let runs = 0;

      await runInTransaction(
        async () => {
          runs += 1;
          await ledger.write(`attempt ${runs}`);
          if (runs === 1) await ledger.failWithSnapshotConflict();
        },
        { retry: 2 },
      );

      expect(await ledger.committedLabels()).toEqual(['attempt 2']);
    },
    { onlyOn: 'rollsBackTransactionOnDeadlock' },
  );

  scenario(
    'R22',
    'a call that caught the deadlock and failed on a later query runs again too',
    added('§11'),
    async () => {
      await expectRetryAfterADeadlock(() => ledger.write('after the deadlock'));
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'R23',
    'a deadlock in a REQUIRES_NEW call does not run the outer call again',
    added('§11'),
    async () => {
      const body = await loseADeadlockOnTheFirstAttempt();
      let outerRuns = 0;

      const outcome = runInTransaction(
        async () => {
          outerRuns += 1;
          await runInTransaction(() => body(rethrow), { propagation: 'requiresNew' });
        },
        { retry: 2 },
      );

      await expect(outcome).rejects.toSatisfy(database.errors.isDeadlock);
      expect(outerRuns).toBe(1);
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'R24',
    'a deadlock that a NESTED call recovered from does not make a later failure retry',
    added('§11'),
    async () => {
      const body = await loseADeadlockOnTheFirstAttempt();
      let runs = 0;

      const outcome = runInTransaction(
        async () => {
          runs += 1;
          await swallow(runInTransaction(() => body(rethrow), { propagation: 'nested' }));
          throw new Abort();
        },
        { retry: 2 },
      );

      await expect(outcome).rejects.toBeInstanceOf(Abort);
      expect(runs).toBe(1);
    },
    { onlyOn: 'abortsTransactionOnStatementError' },
  );

  scenario(
    'R26',
    'a deadlock inside a NESTED call that nobody catches runs the outer call again',
    added('§11'),
    async () => {
      const inNestedCall = (lose: Lose) => runInTransaction(lose, { propagation: 'nested' });

      await expectRetryAfterADeadlock(rethrow, inNestedCall);
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'R27',
    'a deadlock inside dataSource.transaction() that nobody catches runs the call again',
    added('§11'),
    async () => {
      const inManagerTransaction = (lose: Lose) => ledger.dataSource.transaction(lose);

      await expectRetryAfterADeadlock(rethrow, inManagerTransaction);
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'R28',
    'a deadlock from a NESTED call that reaches the caller as the cause of another error runs again',
    added('§11'),
    async () => {
      const wrappedByTheCaller = async (lose: Lose) => {
        try {
          await runInTransaction(lose, { propagation: 'nested' });
        } catch (cause) {
          throw new Error('could not move the stock', { cause });
        }
      };

      await expectRetryAfterADeadlock(rethrow, wrappedByTheCaller);
    },
    { onlyOn: 'connectionPool' },
  );
});

describe('attempts', () => {
  scenario('R04', 'without retry, a failed call runs once', added('§11'), async () => {
    const body = failingUntilAttempt(2);

    await expect(runInTransaction(body.run)).rejects.toBeInstanceOf(Abort);

    expect(body.attempts).toBe(1);
  });

  scenario(
    'R05',
    'each attempt gets a new transaction, so only the successful one leaves writes',
    added('§11'),
    async () => {
      const body = failingUntilAttempt(3);

      await expect(runInTransaction(body.run, { retry: onAbort(3) })).resolves.toBe(3);

      expect(await ledger.committedLabels()).toEqual(['attempt 3']);
    },
  );

  scenario(
    'R06',
    'when the attempts run out, the call rejects with the last error unchanged',
    added('§11'),
    async () => {
      const errors: unknown[] = [];

      const outcome = runInTransaction(
        async () => {
          const error = new Abort(`attempt ${errors.length + 1}`);
          errors.push(error);
          throw error;
        },
        { retry: onAbort(3) },
      );

      await expect(outcome).rejects.toSatisfy((error) => error === errors[2]);
      expect(errors).toHaveLength(3);
    },
  );

  scenario(
    'R07',
    'an error that is not a transaction conflict is not retried',
    added('§11'),
    async () => {
      const body = failingUntilAttempt(2);

      await expect(runInTransaction(body.run, { retry: 3 })).rejects.toBeInstanceOf(Abort);

      expect(body.attempts).toBe(1);
    },
  );

  scenario(
    'R08',
    'delay receives the number of the attempt that failed',
    added('§11'),
    async () => {
      const failedAttempts: number[] = [];
      const delay = (attempt: number) => {
        failedAttempts.push(attempt);
        return 0;
      };

      await runInTransaction(failingUntilAttempt(3).run, { retry: { ...onAbort(5), delay } });

      expect(failedAttempts).toEqual([1, 2]);
    },
  );

  scenario(
    'R09',
    'another transaction can run while a call waits for its next attempt',
    added('§11'),
    async () => {
      let whileWaiting: Promise<void> | undefined;
      const delay = () => {
        whileWaiting = runInTransaction(() => ledger.write('meanwhile'));
        return 200;
      };
      const body = failingUntilAttempt(2);

      const retried = runInTransaction(
        async () => {
          const attempt = await body.run();
          return { attempt, sawTheOther: await ledger.isCommitted('meanwhile') };
        },
        { retry: { ...onAbort(2), delay } },
      );

      await expect(retried).resolves.toEqual({ attempt: 2, sawTheOther: true });
      await whileWaiting;
    },
  );
});

describe('which call retries', () => {
  scenario('R10', 'retry on a call that joins is ignored', added('§11'), async () => {
    const inner = failingUntilAttempt(2);

    const outcome = runInTransaction(() => runInTransaction(inner.run, { retry: onAbort(3) }));

    await expect(outcome).rejects.toBeInstanceOf(Abort);
    expect(inner.attempts).toBe(1);
  });

  scenario(
    'R11',
    'retry on a NESTED call inside a transaction is ignored',
    added('§11'),
    async () => {
      const inner = failingUntilAttempt(2);

      await runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(runInTransaction(inner.run, { propagation: 'nested', retry: onAbort(3) }));
      });

      expect(inner.attempts).toBe(1);
      expect(await ledger.committedLabels()).toEqual(['outer']);
    },
  );

  scenario(
    'R12',
    'REQUIRES_NEW retries on its own, without running the outer call again',
    added('§11'),
    async () => {
      const inner = failingUntilAttempt(2);
      let outerRuns = 0;

      await runInTransaction(async () => {
        outerRuns += 1;
        await ledger.write('outer');
        await runInTransaction(inner.run, { propagation: 'requiresNew', retry: onAbort(2) });
      });

      expect(outerRuns).toBe(1);
      expect(await ledger.committedLabels()).toEqual(['attempt 2', 'outer']);
    },
    { onlyOn: 'connectionPool' },
  );

  scenario('R13', 'the owner runs its joined calls again', added('§11'), async () => {
    const inner = failingUntilAttempt(2);

    await runInTransaction(() => runInTransaction(inner.run), { retry: onAbort(2) });

    expect(await ledger.committedLabels()).toEqual(['attempt 2']);
  });

  scenario(
    'R14',
    'a decorated method runs again with the same this and arguments',
    added('§11'),
    async () => {
      const body = failingUntilAttempt(2);
      const calls: unknown[] = [];

      class Orders {
        name = 'orders';

        @subject.Transactional({ retry: onAbort(2) })
        async place(item: string) {
          calls.push([this.name, item]);
          return body.run();
        }
      }

      await expect(new Orders().place('book')).resolves.toBe(2);
      expect(calls).toEqual([
        ['orders', 'book'],
        ['orders', 'book'],
      ]);
    },
  );
});

describe('retry as a DataSource default', () => {
  afterEach(() => {
    if (subject.name === '1.0') subject.enableTransactional(ledger.dataSource, 'default');
  });

  scenario('R15', 'it applies to every call that owns its transaction', added('§11'), async () => {
    subject.enableTransactional(ledger.dataSource, 'default', { retry: onAbort(2) });

    await expect(runInTransaction(failingUntilAttempt(2).run)).resolves.toBe(2);
  });

  scenario('R16', 'retry: 1 on a call turns it off', added('§11'), async () => {
    subject.enableTransactional(ledger.dataSource, 'default', { retry: onAbort(2) });
    const body = failingUntilAttempt(2);

    await expect(runInTransaction(body.run, { retry: 1 })).rejects.toBeInstanceOf(Abort);

    expect(body.attempts).toBe(1);
  });
});

describe('hooks under retry', () => {
  const registerEveryHook = (events: string[], attempt: number) => {
    beforeCommit(() => events.push(`before commit ${attempt}`));
    afterCommit(() => events.push(`commit ${attempt}`));
    afterRollback(() => events.push(`rollback ${attempt}`));
    afterCompletion(() => events.push(`completion ${attempt}`));
  };

  scenario(
    'R17',
    'hooks of a failed attempt never run when a later one commits',
    added('§11'),
    async () => {
      const events: string[] = [];
      const body = failingUntilAttempt(3);

      await runInTransaction(
        () => {
          registerEveryHook(events, body.attempts + 1);
          return body.run();
        },
        { retry: onAbort(3) },
      );

      expect(events).toEqual(['before commit 3', 'commit 3', 'completion 3']);
    },
  );

  scenario('R18', 'the rollback hooks run once, for the last attempt', added('§11'), async () => {
    const events: string[] = [];
    const body = failingUntilAttempt(neverSucceeds);

    const outcome = runInTransaction(
      () => {
        registerEveryHook(events, body.attempts + 1);
        return body.run();
      },
      { retry: onAbort(3) },
    );

    await expect(outcome).rejects.toBeInstanceOf(Abort);
    expect(events).toEqual(['rollback 3', 'completion 3']);
  });

  scenario(
    'R19',
    'a beforeCommit hook that fails is retried with its transaction',
    added('§11'),
    async () => {
      let hookRuns = 0;

      await runInTransaction(
        async () => {
          await ledger.write(`attempt ${hookRuns + 1}`);
          beforeCommit(() => {
            hookRuns += 1;
            if (hookRuns === 1) throw new Abort();
          });
        },
        { retry: onAbort(2) },
      );

      expect(await ledger.committedLabels()).toEqual(['attempt 2']);
    },
  );
});

describe('a call that committed never runs again', () => {
  scenario('R20', 'when an error listed in noRollbackFor committed it', added('§11'), async () => {
    const body = failingUntilAttempt(neverSucceeds);

    const outcome = runInTransaction(body.run, { retry: onAbort(3), noRollbackFor: [Abort] });

    await expect(outcome).rejects.toBeInstanceOf(Abort);
    expect(await ledger.committedLabels()).toEqual(['attempt 1']);
  });

  scenario('R21', 'when an afterCommit hook fails', added('§11'), async () => {
    const body = failingUntilAttempt(1);

    await runInTransaction(
      () => {
        afterCommit(() => {
          throw new Abort();
        });
        return body.run();
      },
      { retry: onAbort(3), onHookError: () => undefined },
    );

    expect(await ledger.committedLabels()).toEqual(['attempt 1']);
  });

  scenario(
    'R25',
    'when the commit went through but reporting it failed',
    added('§11'),
    async () => {
      const body = failingUntilAttempt(1);
      const everyError = { attempts: 3, delay: 0, on: () => true };

      const outcome = runInTransaction(
        async () => {
          await body.run();
          failAfterNextTransactionCommit();
        },
        { retry: everyError },
      );

      await expect(outcome).rejects.toBeInstanceOf(SubscriberFailure);
      expect(await ledger.committedLabels()).toEqual(['attempt 1']);
    },
  );
});

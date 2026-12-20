import { afterEach, describe, expect, it } from 'vitest';

import { afterCommit, afterRollback } from '../../src/hooks';
import { runInTransaction } from '../../src/run-in-transaction';
import { disableTransactionalTesting, enableTransactionalTesting } from '../../src/testing';

afterEach(() => disableTransactionalTesting());

describe('enableTransactionalTesting()', () => {
  it('lets transactional code run with no DataSource enabled, firing hooks as in production', async () => {
    enableTransactionalTesting();
    const events: string[] = [];

    const outcome = await runInTransaction(async () => {
      afterCommit(() => events.push('commit'));
      return 'done';
    });

    expect(outcome).toBe('done');
    expect(events).toEqual(['commit']);
  });

  it("with hooks: 'manual', holds after-hooks until the test flushes them as committed", async () => {
    const testing = enableTransactionalTesting({ hooks: 'manual' });
    const events: string[] = [];

    await runInTransaction(async () => {
      afterCommit(() => events.push('commit'));
      afterRollback(() => events.push('rollback'));
    });
    expect(events).toEqual([]);

    await testing.flushCommitHooks();
    await testing.flushCommitHooks();

    expect(events).toEqual(['commit']);
  });

  it('flushRollbackHooks(error) runs the held rollback hooks with that error', async () => {
    const testing = enableTransactionalTesting({ hooks: 'manual' });
    const failure = new Error('simulated');
    const seen: unknown[] = [];

    await runInTransaction(async () => {
      afterRollback((error) => seen.push(error));
    });
    await testing.flushRollbackHooks(failure);

    expect(seen).toEqual([failure]);
  });

  it('runs calls that name a DataSource when none is enabled', async () => {
    enableTransactionalTesting();

    const outcome = await runInTransaction(async () => 'done', { dataSource: 'primary' });

    expect(outcome).toBe('done');
  });

  it('one flush also runs the hooks of transactions started by flushed hooks', async () => {
    const testing = enableTransactionalTesting({ hooks: 'manual' });
    const events: string[] = [];

    await runInTransaction(async () => {
      afterCommit(() =>
        runInTransaction(async () => {
          afterCommit(() => events.push('outbox sent'));
        }),
      );
    });
    await testing.flushCommitHooks();

    expect(events).toEqual(['outbox sent']);
  });

  it('throws again once testing is disabled', async () => {
    enableTransactionalTesting();
    disableTransactionalTesting();

    await expect(runInTransaction(async () => undefined)).rejects.toMatchObject({
      code: 'TRANSACTIONAL_NOT_ENABLED',
    });
  });
});

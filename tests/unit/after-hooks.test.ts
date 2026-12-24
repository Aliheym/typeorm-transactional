import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HooksFailedError } from '../../src/errors';
import { afterCommit, afterRollback } from '../../src/hooks';
import { runInTransaction } from '../../src/run-in-transaction';
import { disableTransactionalTesting, enableTransactionalTesting } from '../../src/testing';

const nextMacrotask = () => new Promise(setImmediate);

const failWith = (error: Error) => () => {
  throw error;
};

const first = new Error('first');
const second = new Error('second');

beforeEach(() => {
  enableTransactionalTesting();
});

afterEach(() => {
  disableTransactionalTesting();
  vi.restoreAllMocks();
});

describe('rejectOnHookError', () => {
  it('rejects with every hook error once all hooks have run', async () => {
    const events: string[] = [];

    const outcome = runInTransaction(
      async () => {
        afterCommit(failWith(first));
        afterCommit(failWith(second));
        afterCommit(() => events.push('last hook'));
      },
      { rejectOnHookError: true },
    );

    await expect(outcome).rejects.toMatchObject({
      code: 'TRANSACTIONAL_HOOKS_FAILED',
      errors: [first, second],
      cause: first,
    });
    expect(events).toEqual(['last hook']);
  });

  it('resolves when every hook succeeds', async () => {
    const outcome = runInTransaction(
      async () => {
        afterCommit(() => undefined);
        return 'done';
      },
      { rejectOnHookError: true },
    );

    await expect(outcome).resolves.toBe('done');
  });

  it('keeps the original error of a call that rolled back, and reports the hook error', async () => {
    const reported: unknown[] = [];

    const outcome = runInTransaction(
      async () => {
        afterRollback(failWith(second));
        throw first;
      },
      { rejectOnHookError: true, onHookError: (error) => reported.push(error) },
    );

    await expect(outcome).rejects.toBe(first);
    expect(reported).toEqual([second]);
  });

  it('keeps the original error of a call that committed because of noRollbackFor', async () => {
    const reported: unknown[] = [];

    const outcome = runInTransaction(
      async () => {
        afterCommit(failWith(second));
        throw first;
      },
      {
        rejectOnHookError: true,
        noRollbackFor: [Error],
        onHookError: (error) => reported.push(error),
      },
    );

    await expect(outcome).rejects.toBe(first);
    expect(reported).toEqual([second]);
  });

  it('reports a background hook to onHookError, since the call does not wait for it', async () => {
    const reported: unknown[] = [];

    await runInTransaction(async () => afterCommit(failWith(first), { background: true }), {
      rejectOnHookError: true,
      onHookError: (error) => reported.push(error),
    });
    await nextMacrotask();

    expect(reported).toEqual([first]);
  });

  it("with hooks: 'manual', rejects the flush after running every held hook", async () => {
    const testing = enableTransactionalTesting({ hooks: 'manual' });
    const events: string[] = [];

    await runInTransaction(async () => afterCommit(failWith(first)), { rejectOnHookError: true });
    await runInTransaction(async () => afterCommit(() => events.push('second call')));

    await expect(testing.flushCommitHooks()).rejects.toBeInstanceOf(HooksFailedError);
    expect(events).toEqual(['second call']);
  });
});

describe("afterCommit(hook, { withoutTransaction: 'run' })", () => {
  const runWhenOutside = { withoutTransaction: 'run' } as const;

  it('runs the hook at once outside any transactional call', () => {
    const events: string[] = [];

    afterCommit(() => events.push('hook'), runWhenOutside);

    expect(events).toEqual(['hook']);
  });

  it('waits for the commit inside a transactional call', async () => {
    const events: string[] = [];

    await runInTransaction(async () => {
      afterCommit(() => events.push('hook'), runWhenOutside);
      events.push('body');
    });

    expect(events).toEqual(['body', 'hook']);
  });

  it('reports a failing hook instead of throwing or rejecting', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    afterCommit(failWith(first), runWhenOutside);
    afterCommit(async () => failWith(second)(), runWhenOutside);
    await nextMacrotask();

    expect(log.mock.calls.map(([, error]) => error)).toEqual([first, second]);
  });

  it('still throws without the option', () => {
    expect(() => afterCommit(() => undefined)).toThrow("withoutTransaction: 'run'");
  });
});

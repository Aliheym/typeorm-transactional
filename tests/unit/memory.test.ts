import { AsyncLocalStorage } from 'node:async_hooks';
import { setImmediate as nextMacrotask } from 'node:timers/promises';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  getTransactionalContext,
  runInTransaction as runInLegacyTransaction,
} from '../../src/compat';
import { currentScope } from '../../src/context';
import { TransactionRequiredError } from '../../src/errors';
import { afterCommit, afterRollback, beforeCommit } from '../../src/hooks';
import type { Propagation } from '../../src/options';
import { runInTransaction } from '../../src/run-in-transaction';
import { disableTransactional, enableTransactional } from '../../src/setup';
import { disableTransactionalTesting, enableTransactionalTesting } from '../../src/testing';
import { fakeDataSource } from './fake-data-source';

setFlagsFromString('--expose-gc');
const collectGarbage = runInNewContext('gc') as () => void;

const isCollected = async (reference: WeakRef<object>) => {
  for (let round = 0; round < 5; round += 1) {
    await nextMacrotask();
    collectGarbage();
  }

  return reference.deref() === undefined;
};

const ignore = () => {};

const keepContext = () => {
  const runInContext = AsyncLocalStorage.snapshot();

  return () => runInContext(ignore);
};

type RegisterHook = (hook: () => unknown) => void;

const registerHookHoldingPayload = (register: RegisterHook) => {
  const payload = { rows: [1, 2, 3] };
  register(() => payload.rows.length);

  return new WeakRef(payload);
};

beforeEach(() => enableTransactionalTesting());

afterEach(() => disableTransactionalTesting());

describe('work that outlives its transaction, such as a pooled connection or a timer', () => {
  it.each<[string, RegisterHook]>([
    ['beforeCommit', beforeCommit],
    ['afterCommit', afterCommit],
    ['afterRollback', afterRollback],
  ])('does not keep what an %s hook captured', async (_, register) => {
    const { payload, keptContext } = await runInTransaction(async () => ({
      payload: registerHookHoldingPayload(register),
      keptContext: keepContext(),
    }));

    expect(await isCollected(payload)).toBe(true);
    keptContext();
  });

  it.each<Propagation>(['required', 'nested', 'supports'])(
    'does not keep what a hook captured inside an inner %s call',
    async (propagation) => {
      const inner = async () => ({
        payload: registerHookHoldingPayload(afterCommit),
        keptContext: keepContext(),
      });

      const { payload, keptContext } = await runInTransaction(() =>
        runInTransaction(inner, { propagation }),
      );

      expect(await isCollected(payload)).toBe(true);
      keptContext();
    },
  );

  it('does not keep the work of an inner call that asked for an isolation level', async () => {
    const runInnerCallHoldingPayload = async () => {
      const payload = { rows: [1, 2, 3] };
      const workOnPayload = async () => {
        payload.rows.pop();

        return keepContext();
      };
      const keptContext = await runInTransaction(workOnPayload, { isolationLevel: 'serializable' });

      return { payload: new WeakRef(payload), keptContext };
    };

    const { payload, keptContext } = await runInTransaction(runInnerCallHoldingPayload);

    expect(await isCollected(payload)).toBe(true);
    keptContext();
  });

  it('does not keep what a hook captured in an attempt that was retried', async () => {
    const attempts: { payload: WeakRef<object>; keptContext: () => void }[] = [];
    const failOnce = async () => {
      attempts.push({
        payload: registerHookHoldingPayload(afterCommit),
        keptContext: keepContext(),
      });

      if (attempts.length === 1) throw new Error('conflict');
    };

    await runInTransaction(failOnce, { retry: { attempts: 2, on: () => true, delay: () => 0 } });

    const [failedAttempt] = attempts;
    expect(await isCollected(failedAttempt?.payload as WeakRef<object>)).toBe(true);
    failedAttempt?.keptContext();
  });
});

describe('a job that schedules its next run from inside its own transaction', () => {
  type ScheduledFrom = 'the call itself' | 'an inner call';

  const runs = 5;

  const runChain = (propagation: Propagation, scheduledFrom: ScheduledFrom) =>
    new Promise<{ firstScope: WeakRef<object>; keptContext: () => void }>((resolve, reject) => {
      let firstScope: WeakRef<object> | undefined;

      const schedule = async (run: number) => {
        if (run < runs) setImmediate(job, run + 1);
      };

      const work = async (run: number) => {
        firstScope ??= new WeakRef(currentScope() as object);

        if (run === runs) {
          resolve({ firstScope, keptContext: keepContext() });
        }

        if (scheduledFrom === 'an inner call') await runInTransaction(() => schedule(run));
        else await schedule(run);
      };

      const job = (run: number) => {
        runInTransaction(() => work(run), { propagation }).catch(reject);
      };

      job(1);
    });

  it.each<[Propagation, ScheduledFrom]>([
    ['required', 'the call itself'],
    ['required', 'an inner call'],
    ['requiresNew', 'the call itself'],
    ['nested', 'the call itself'],
    ['notSupported', 'the call itself'],
  ])('does not keep earlier %s runs, scheduled from %s', async (propagation, scheduledFrom) => {
    const { firstScope, keptContext } = await runChain(propagation, scheduledFrom);

    expect(await isCollected(firstScope)).toBe(true);
    keptContext();
  });
});

describe('a job on the 0.x API that schedules its next run from inside its own call', () => {
  const runs = 5;
  const failure = new Error('the run failed');

  const failBeforeAnyAwait = () => {
    throw failure;
  };

  const runChain = (endRun: () => Promise<void>) =>
    new Promise<{ firstReport: WeakRef<object>; keptContext: () => void }>((resolve, reject) => {
      const context = getTransactionalContext();
      let firstReport: WeakRef<object> | undefined;

      const work = (run: number) => {
        const report = { run };
        context.set('report', report);
        firstReport ??= new WeakRef(report);

        if (run === runs) {
          resolve({ firstReport, keptContext: keepContext() });
        }

        if (run < runs) setImmediate(job, run + 1);

        return endRun();
      };

      const rejectUnlessExpected = (error: unknown) => {
        if (error !== failure) reject(error);
      };

      const job = (run: number) => {
        runInLegacyTransaction(() => work(run)).catch(rejectUnlessExpected);
      };

      job(1);
    });

  it.each<[string, () => Promise<void>]>([
    ['finish', async () => {}],
    ['throw before their first await', failBeforeAnyAwait],
  ])(
    'does not keep what earlier runs set in the transactional context when they %s',
    async (_, endRun) => {
      const { firstReport, keptContext } = await runChain(endRun);

      expect(await isCollected(firstReport)).toBe(true);
      keptContext();
    },
  );
});

describe('late work of an inner transaction, while the outer one is still running', () => {
  const orders = fakeDataSource();
  const reports = fakeDataSource();

  beforeEach(() => {
    enableTransactional(orders, { name: 'orders' });
    enableTransactional(reports, { name: 'reports' });
  });

  afterEach(() => {
    disableTransactional(orders);
    disableTransactional(reports);
  });

  it.each<Propagation>(['requiresNew', 'notSupported'])(
    'still cannot join the outer transaction from a finished %s call',
    async (propagation) => {
      const captureContext = async () => AsyncLocalStorage.snapshot();
      const runOnReports = () => runInTransaction(captureContext, { dataSource: 'reports' });
      const joinOnOrders = () =>
        runInTransaction(async () => 'joined', { dataSource: 'orders', propagation: 'mandatory' });

      const lateCall = runInTransaction(
        async () => {
          const inInnerCall = await runInTransaction(captureContext, {
            dataSource: 'orders',
            propagation,
          });
          const inLateCall = await inInnerCall(runOnReports);

          return await inLateCall(joinOnOrders);
        },
        { dataSource: 'orders' },
      );

      await expect(lateCall).rejects.toThrow(TransactionRequiredError);
    },
  );
});

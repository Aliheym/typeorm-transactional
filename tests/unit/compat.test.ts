import { DataSource } from 'typeorm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  addTransactionalDataSource,
  deleteDataSourceByName,
  getDataSourceByName,
  getTransactionalContext,
  initializeTransactionalContext,
  Propagation,
  runInTransaction,
  runOnTransactionCommit,
  runOnTransactionComplete,
  runOnTransactionRollback,
  StorageDriver,
  Transactional,
  wrapInTransaction,
} from '../../src/compat';
import { runInTransaction as runInCoreTransaction } from '../../src/run-in-transaction';
import { disableTransactionalTesting, enableTransactionalTesting } from '../../src/testing';

const createDataSource = () => new DataSource({ type: 'postgres' });

const nextMacrotask = () => new Promise((resolve) => setImmediate(resolve));

const registerDefault = () => addTransactionalDataSource(createDataSource());

afterEach(() => {
  deleteDataSourceByName('default');
  deleteDataSourceByName('analytics');
  disableTransactionalTesting();
  vi.restoreAllMocks();
});

describe('registering DataSources', () => {
  it('returns the DataSource, before it is initialized, as Nest factories need', () => {
    const dataSource = createDataSource();

    expect(addTransactionalDataSource(dataSource)).toBe(dataSource);
    expect(getDataSourceByName('default')).toBe(dataSource);
  });

  it('accepts a name and the 0.x patch option', () => {
    const dataSource = createDataSource();

    addTransactionalDataSource({ name: 'analytics', dataSource, patch: false });

    expect(getDataSourceByName('analytics')).toBe(dataSource);
    expect(getDataSourceByName('default')).toBeUndefined();
  });

  it('reports whether deleteDataSourceByName() removed anything', () => {
    registerDefault();

    expect(deleteDataSourceByName('default')).toBe(true);
    expect(deleteDataSourceByName('default')).toBe(false);
    expect(getDataSourceByName('default')).toBeUndefined();
  });

  it('rejects a call that names a DataSource nobody registered', async () => {
    registerDefault();

    const outcome = runInTransaction(async () => 'done', { connectionName: 'missing' });

    await expect(outcome).rejects.toMatchObject({ code: 'TRANSACTIONAL_UNKNOWN_DATA_SOURCE' });
  });
});

describe('initializeTransactionalContext()', () => {
  it('warns that cls-hooked is gone', () => {
    const emitWarning = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);

    initializeTransactionalContext({ storageDriver: StorageDriver.CLS_HOOKED });

    expect(emitWarning).toHaveBeenCalledWith(expect.stringContaining('cls-hooked'), {
      type: 'DeprecationWarning',
      code: 'TYPEORM_TRANSACTIONAL_DEP001',
    });
  });
});

describe('legacy behaviour', () => {
  it('keeps a switch that is passed as undefined', async () => {
    registerDefault();
    initializeTransactionalContext({ legacy: { commitAfterCaughtFailure: undefined } });

    const outcome = runInTransaction(async () => {
      const inner = runInTransaction(() => Promise.reject(new Error('caught')));
      await inner.catch(() => undefined);
      return 'done';
    });

    await expect(outcome).resolves.toBe('done');
  });
});

describe('getTransactionalContext()', () => {
  it('is active only inside a call and keeps values set by an outer call', async () => {
    registerDefault();
    const context = getTransactionalContext();

    const seenByInnerCall = await runInTransaction(async () => {
      context.set('tenant', 'acme');
      return runInTransaction(async () => context.get('tenant'));
    });

    expect(seenByInnerCall).toBe('acme');
    expect(context.active).toBe(false);
  });

  it('shows an inner call a value the outer call sets while the inner call is running', async () => {
    registerDefault();
    const context = getTransactionalContext();

    const seenByInnerCall = await runInTransaction(async () => {
      const inner = runInTransaction(async () => {
        await nextMacrotask();

        return context.get('tenant');
      });
      context.set('tenant', 'acme');

      return inner;
    });

    expect(seenByInnerCall).toBe('acme');
  });

  it('keeps the values of the call that started it for work that outlives its own call', async () => {
    registerDefault();
    const context = getTransactionalContext();
    let lateWork: Promise<unknown> = Promise.resolve();

    await runInTransaction(async () => {
      context.set('tenant', 'acme');
      await runInTransaction(async () => {
        lateWork = nextMacrotask().then(() => context.get('tenant'));
      });
    });

    expect(await lateWork).toBe('acme');
  });

  it('keeps a value set by an inner call away from the outer call', async () => {
    registerDefault();
    const context = getTransactionalContext();

    const seenByOuterCall = await runInTransaction(async () => {
      context.set('tenant', 'acme');
      await runInTransaction(async () => context.set('tenant', 'globex'));

      return context.get('tenant');
    });

    expect(seenByOuterCall).toBe('acme');
  });

  it('returns from run() exactly what the callback returned', () => {
    const work = Promise.resolve('done');

    expect(getTransactionalContext().run(() => work)).toBe(work);
  });

  it('refuses to set a value outside a call, where it would be lost', () => {
    const context = getTransactionalContext();

    expect(() => context.set('tenant', 'acme')).toThrow(/outside a transactional call/);
  });
});

describe('wrapping functions', () => {
  it('keeps this, the arguments and the return value', async () => {
    registerDefault();
    const counter = {
      step: 2,
      add: wrapInTransaction(async function (this: { step: number }, value: number) {
        return this.step + value;
      }),
    };

    expect(await counter.add(3)).toBe(5);
  });

  it('decorates methods, including ones that return a plain value', async () => {
    registerDefault();
    class Orders {
      count() {
        return 7;
      }
    }
    const descriptor = Object.getOwnPropertyDescriptor(
      Orders.prototype,
      'count',
    ) as PropertyDescriptor;
    Transactional()(Orders.prototype, 'count', descriptor);
    Object.defineProperty(Orders.prototype, 'count', descriptor);

    const { count } = Orders.prototype;

    expect(await count()).toBe(7);
    expect(count.name).toBe('count');
  });

  it('rejects an unknown propagation', async () => {
    registerDefault();

    const outcome = runInTransaction(async () => 'done', {
      propagation: 'SOMETIMES' as Propagation,
    });

    await expect(outcome).rejects.toMatchObject({ code: 'TRANSACTIONAL_INVALID_OPTION' });
  });
});

describe('propagation errors', () => {
  it.each([
    ['MANDATORY outside a transaction', Propagation.MANDATORY, Propagation.SUPPORTS],
    ['NEVER inside a transaction', Propagation.NEVER, Propagation.REQUIRED],
  ])('keeps the 0.x error name for %s', async (_, propagation, outer) => {
    registerDefault();

    const outcome = runInTransaction(
      () => runInTransaction(async () => undefined, { propagation }),
      { propagation: outer },
    );

    await expect(outcome).rejects.toMatchObject({ name: 'TransactionalError' });
  });
});

describe('hooks', () => {
  it('passes the error to the rollback and complete hooks', async () => {
    registerDefault();
    const failure = new Error('failure');
    const events: unknown[] = [];

    const outcome = runInTransaction(async () => {
      runOnTransactionRollback((error) => events.push(['rollback', error]));
      runOnTransactionComplete((error) => events.push(['complete', error]));
      throw failure;
    });

    await expect(outcome).rejects.toBe(failure);
    await nextMacrotask();
    expect(events).toEqual([
      ['rollback', failure],
      ['complete', failure],
    ]);
  });

  it('drops a hook registered by another hook, like 0.x', async () => {
    registerDefault();
    const events: string[] = [];

    await runInTransaction(async () => {
      runOnTransactionCommit(() => {
        runOnTransactionCommit(() => events.push('inner'));
        events.push('outer');
      });
    });
    await nextMacrotask();
    await nextMacrotask();

    expect(events).toEqual(['outer']);
  });

  it('drops a hook registered by a hook of a 1.0 call', async () => {
    registerDefault();
    const reported: unknown[] = [];

    await runInCoreTransaction(async () => {
      runOnTransactionCommit(() => {
        try {
          runOnTransactionCommit(() => undefined);
        } catch (error) {
          reported.push(error);
        }
      });
    });
    await nextMacrotask();

    expect(reported).toEqual([]);
  });

  it('runs held hooks before flushCommitHooks() resolves', async () => {
    registerDefault();
    const testing = enableTransactionalTesting({ hooks: 'manual' });
    const events: string[] = [];

    await runInTransaction(async () => {
      runOnTransactionCommit(async () => {
        await nextMacrotask();
        events.push('commit');
      });
    });
    await testing.flushCommitHooks();

    expect(events).toEqual(['commit']);
  });

  it('throws when a hook is registered outside any call', () => {
    expect(() => runOnTransactionCommit(() => undefined)).toThrow();
  });
});

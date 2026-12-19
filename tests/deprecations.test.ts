import type { DataSource, EntityManager } from 'typeorm';

type Library = typeof import('../src');

const CLS_HOOKED_DEPRECATION = 'TYPEORM_TRANSACTIONAL_DEP001';
const NESTED_DEPRECATION = 'TYPEORM_TRANSACTIONAL_DEP002';
const CAUGHT_INNER_FAILURE_DEPRECATION = 'TYPEORM_TRANSACTIONAL_DEP003';
const UNAWAITED_HOOKS_DEPRECATION = 'TYPEORM_TRANSACTIONAL_DEP004';

const loadFreshLibrary = () => {
  let library!: Library;
  jest.isolateModules(() => {
    library = require('../src');
  });
  return library;
};

const createFakeDataSource = () =>
  ({
    transaction: (runInTransaction: (entityManager: EntityManager) => unknown) =>
      runInTransaction({} as EntityManager),
  } as unknown as DataSource);

const loadLibraryWithFakeDataSource = (driver: 'CLS_HOOKED' | 'ASYNC_LOCAL_STORAGE') => {
  const library = loadFreshLibrary();
  library.initializeTransactionalContext({ storageDriver: library.StorageDriver[driver] });
  library.addTransactionalDataSource({ dataSource: createFakeDataSource(), patch: false });
  return library;
};

describe('deprecation warnings', () => {
  let emitWarning: jest.SpyInstance;

  const warningsWithCode = (code: string) =>
    emitWarning.mock.calls.filter(([, options]) => options?.code === code);

  beforeEach(() => {
    emitWarning = jest.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
  });

  afterEach(() => {
    emitWarning.mockRestore();
  });

  describe('cls-hooked storage driver', () => {
    it('warns once when no storage driver is set, since cls-hooked is the default', () => {
      const { initializeTransactionalContext } = loadFreshLibrary();

      initializeTransactionalContext();
      initializeTransactionalContext();

      expect(warningsWithCode(CLS_HOOKED_DEPRECATION)).toEqual([
        [
          expect.stringContaining('storageDriver'),
          { type: 'DeprecationWarning', code: CLS_HOOKED_DEPRECATION },
        ],
      ]);
    });

    it('warns once when cls-hooked is chosen explicitly', () => {
      const { initializeTransactionalContext, StorageDriver } = loadFreshLibrary();

      initializeTransactionalContext({ storageDriver: StorageDriver.CLS_HOOKED });

      expect(warningsWithCode(CLS_HOOKED_DEPRECATION)).toHaveLength(1);
    });

    it.each(['ASYNC_LOCAL_STORAGE', 'AUTO'] as const)(
      'does not warn for the %s storage driver',
      (driver) => {
        const { initializeTransactionalContext, StorageDriver } = loadFreshLibrary();

        initializeTransactionalContext({ storageDriver: StorageDriver[driver] });

        expect(warningsWithCode(CLS_HOOKED_DEPRECATION)).toHaveLength(0);
      },
    );
  });

  describe.each(['CLS_HOOKED', 'ASYNC_LOCAL_STORAGE'] as const)(
    'NESTED propagation with the %s storage driver',
    (driver) => {
      it('warns once, the first time a NESTED transaction runs', async () => {
        const { runInTransaction, Propagation } = loadLibraryWithFakeDataSource(driver);
        const options = { propagation: Propagation.NESTED };

        expect(warningsWithCode(NESTED_DEPRECATION)).toHaveLength(0);

        await runInTransaction(async () => 'first', options);
        await runInTransaction(async () => 'second', options);

        expect(warningsWithCode(NESTED_DEPRECATION)).toEqual([
          [
            expect.stringContaining('REQUIRES_NEW'),
            { type: 'DeprecationWarning', code: NESTED_DEPRECATION },
          ],
        ]);
      });

      it('still runs NESTED as a new transaction and returns its result', async () => {
        const { runInTransaction, Propagation } = loadLibraryWithFakeDataSource(driver);

        await expect(
          runInTransaction(async () => 'result', { propagation: Propagation.NESTED }),
        ).resolves.toBe('result');
      });

      it.each(['REQUIRED', 'REQUIRES_NEW', 'SUPPORTS'] as const)(
        'does not warn for %s',
        async (propagation) => {
          const { runInTransaction, Propagation } = loadLibraryWithFakeDataSource(driver);

          await runInTransaction(async () => undefined, {
            propagation: Propagation[propagation],
          });

          expect(warningsWithCode(NESTED_DEPRECATION)).toHaveLength(0);
        },
      );
    },
  );

  describe.each(['CLS_HOOKED', 'ASYNC_LOCAL_STORAGE'] as const)(
    'a failed inner call caught by the outer one with the %s storage driver',
    (driver) => {
      const failInner = () => Promise.reject(new Error('inner failure'));

      const runOuterCatchingInnerFailure = (
        library: Library,
        propagation: keyof typeof library.Propagation,
      ) =>
        library.runInTransaction(async () => {
          await library
            .runInTransaction(failInner, { propagation: library.Propagation[propagation] })
            .catch(() => undefined);
        });

      it.each(['REQUIRED', 'SUPPORTS', 'MANDATORY'] as const)(
        'warns once when a %s call that joined the transaction fails and the transaction still commits',
        async (propagation) => {
          const library = loadLibraryWithFakeDataSource(driver);

          await runOuterCatchingInnerFailure(library, propagation);
          await runOuterCatchingInnerFailure(library, propagation);

          expect(warningsWithCode(CAUGHT_INNER_FAILURE_DEPRECATION)).toEqual([
            [
              expect.stringContaining('rollback-only'),
              { type: 'DeprecationWarning', code: CAUGHT_INNER_FAILURE_DEPRECATION },
            ],
          ]);
        },
      );

      it('does not warn when the outer call fails too, so the transaction rolls back', async () => {
        const { runInTransaction } = loadLibraryWithFakeDataSource(driver);

        await expect(
          runInTransaction(async () => {
            await runInTransaction(failInner);
          }),
        ).rejects.toThrow('inner failure');

        expect(warningsWithCode(CAUGHT_INNER_FAILURE_DEPRECATION)).toHaveLength(0);
      });

      it.each(['REQUIRES_NEW', 'NESTED', 'NOT_SUPPORTED'] as const)(
        'does not warn when a failed %s call did not join the transaction',
        async (propagation) => {
          await runOuterCatchingInnerFailure(loadLibraryWithFakeDataSource(driver), propagation);

          expect(warningsWithCode(CAUGHT_INNER_FAILURE_DEPRECATION)).toHaveLength(0);
        },
      );

      it('does not warn when the inner call succeeds', async () => {
        const { runInTransaction } = loadLibraryWithFakeDataSource(driver);

        await runInTransaction(async () => {
          await runInTransaction(async () => 'inner');
        });

        expect(warningsWithCode(CAUGHT_INNER_FAILURE_DEPRECATION)).toHaveLength(0);
      });
    },
  );

  describe.each(['CLS_HOOKED', 'ASYNC_LOCAL_STORAGE'] as const)(
    'transaction hooks with the %s storage driver',
    (driver) => {
      it.each([
        'runOnTransactionCommit',
        'runOnTransactionRollback',
        'runOnTransactionComplete',
      ] as const)('warns once, the first time %s registers a hook', async (registerHook) => {
        const library = loadLibraryWithFakeDataSource(driver);

        await library.runInTransaction(async () => {
          library[registerHook](() => undefined);
          library[registerHook](() => undefined);
        });

        expect(warningsWithCode(UNAWAITED_HOOKS_DEPRECATION)).toEqual([
          [
            expect.stringContaining('awaited'),
            { type: 'DeprecationWarning', code: UNAWAITED_HOOKS_DEPRECATION },
          ],
        ]);
      });

      it('does not warn when no hook is registered', async () => {
        const { runInTransaction } = loadLibraryWithFakeDataSource(driver);

        await runInTransaction(async () => 'result');

        expect(warningsWithCode(UNAWAITED_HOOKS_DEPRECATION)).toHaveLength(0);
      });
    },
  );
});

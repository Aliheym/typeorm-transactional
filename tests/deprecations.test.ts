import type { DataSource, EntityManager } from 'typeorm';

type Library = typeof import('../src');

const CLS_HOOKED_DEPRECATION = 'TYPEORM_TRANSACTIONAL_DEP001';
const NESTED_DEPRECATION = 'TYPEORM_TRANSACTIONAL_DEP002';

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
      const setUp = () => {
        const library = loadFreshLibrary();
        library.initializeTransactionalContext({
          storageDriver: library.StorageDriver[driver],
        });
        library.addTransactionalDataSource({
          dataSource: createFakeDataSource(),
          patch: false,
        });
        return library;
      };

      it('warns once, the first time a NESTED transaction runs', async () => {
        const { runInTransaction, Propagation } = setUp();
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
        const { runInTransaction, Propagation } = setUp();

        await expect(
          runInTransaction(async () => 'result', { propagation: Propagation.NESTED }),
        ).resolves.toBe('result');
      });

      it.each(['REQUIRED', 'REQUIRES_NEW', 'SUPPORTS'] as const)(
        'does not warn for %s',
        async (propagation) => {
          const { runInTransaction, Propagation } = setUp();

          await runInTransaction(async () => undefined, {
            propagation: Propagation[propagation],
          });

          expect(warningsWithCode(NESTED_DEPRECATION)).toHaveLength(0);
        },
      );
    },
  );
});

import type { QueryRunner } from 'typeorm';
import { describe, expect, vi } from 'vitest';

import { database } from './support/database';
import { added, change, same, scenario } from './support/intent';
import {
  failNextTransactionRollback,
  failNextTransactionStart,
  SubscriberFailure,
  useLedgers,
} from './support/ledger';
import {
  Abort,
  expectToAbort,
  expectTransactionalError,
  swallow,
  writeThenFailWith,
} from './support/outcomes';
import { byVersion, forVersion, subject } from './support/subject';

const { runInTransaction, afterCommit } = subject;

const { default: ledger, second } = useLedgers('default', 'second');

type Dispose = (this: QueryRunner) => Promise<void>;

const disposeAsAwaitUsingDoes = (queryRunner: QueryRunner) => {
  const dispose: Dispose = Reflect.get(queryRunner, Symbol.asyncDispose) ?? queryRunner.release;

  return dispose.call(queryRunner);
};

const withDisposedQueryRunner = async (use: (queryRunner: QueryRunner) => Promise<unknown>) => {
  const queryRunner = ledger.dataSource.createQueryRunner();

  try {
    await use(queryRunner);
  } finally {
    await disposeAsAwaitUsingDoes(queryRunner);
  }
};

const writeWithDisposedQueryRunner = (label: string) => {
  const insert = `INSERT INTO ledger (label) VALUES ('${label}')`;

  return withDisposedQueryRunner((queryRunner) => queryRunner.query(insert));
};

const joinsOnlyIn10 = () => byVersion({ '0.6': false, '1.0': true });

const rolledBackWith = async (label: string, write: () => Promise<unknown>) => {
  await expectToAbort(write);
  return !(await ledger.isCommitted(label));
};

const readIsolation = () => ledger.currentIsolation();

const expectIsolationMismatchIn = async (outcome: Promise<unknown>) => {
  const error = await expectTransactionalError(outcome, 'IsolationLevelMismatchError');

  expect(error).toMatchObject({ requested: 'serializable', callName: readIsolation.name });
};

describe('ways of reaching the database inside a transaction', () => {
  scenario('A01', 'a repository created before the transaction joins it', same, async () => {
    expect(await rolledBackWith('a', () => ledger.repository.insert({ label: 'a' }))).toBe(true);
  });

  scenario('A02', 'a repository created inside the transaction joins it', same, async () => {
    const write = () => ledger.dataSource.getRepository('Entry').insert({ label: 'a' });

    expect(await rolledBackWith('a', write)).toBe(true);
  });

  scenario('A03', 'a custom repository made with extend() joins it', same, async () => {
    expect(await rolledBackWith('a', () => ledger.customRepository.record('a'))).toBe(true);
  });

  scenario('A04', 'dataSource.query joins it', same, async () => {
    const write = () => ledger.dataSource.query("INSERT INTO ledger (label) VALUES ('a')");

    expect(await rolledBackWith('a', write)).toBe(true);
  });

  scenario('A05', 'dataSource.createQueryBuilder joins it', same, async () => {
    const write = () =>
      ledger.dataSource
        .createQueryBuilder()
        .insert()
        .into('ledger')
        .values({ label: 'a' })
        .execute();

    expect(await rolledBackWith('a', write)).toBe(true);
  });

  scenario('A06', 'repository.createQueryBuilder joins it', same, async () => {
    const write = () =>
      ledger.repository.createQueryBuilder().insert().values({ label: 'a' }).execute();

    expect(await rolledBackWith('a', write)).toBe(true);
  });

  scenario('A07', 'dataSource.manager read inside the transaction joins it', same, async () => {
    const write = () => ledger.dataSource.manager.insert('Entry', { label: 'a' });

    expect(await rolledBackWith('a', write)).toBe(true);
  });

  scenario(
    'A08',
    'an EntityManager captured before the transaction',
    change('§5', '0.6 does not join it; 1.0 joins, like a boot-time repository', { compat: '1.0' }),
    async () => {
      const bootTimeManager = ledger.dataSource.manager;

      const write = () => bootTimeManager.insert('Entry', { label: 'a' });

      expect(await rolledBackWith('a', write)).toBe(joinsOnlyIn10());
    },
  );

  scenario(
    'A09',
    'dataSource.transaction() inside the transaction',
    change(
      '§5',
      '0.6 runs a separate transaction that survives the outer rollback; 1.0 makes it a savepoint',
      { compat: '1.0' },
    ),
    async () => {
      const write = () =>
        ledger.dataSource.transaction((manager) => manager.insert('Entry', { label: 'a' }));

      expect(await rolledBackWith('a', write)).toBe(joinsOnlyIn10());
    },
  );

  scenario('A10', "the transaction's manager.transaction() becomes a savepoint", same, async () => {
    await runInTransaction(async () => {
      await ledger.write('outer');
      await swallow(
        ledger.dataSource.manager.transaction(async (manager) => {
          await manager.insert('Entry', { label: 'inner' });
          throw new Abort();
        }),
      );
    });

    expect(await ledger.committedLabels()).toEqual(['outer']);
  });

  scenario(
    'A11',
    'a QueryRunner created by user code inside the transaction',
    change('§5', '0.6 gives it its own connection; 1.0 returns the transaction runner', {
      compat: '1.0',
    }),
    async () => {
      const write = async () => {
        const queryRunner = ledger.dataSource.createQueryRunner();
        try {
          await queryRunner.query("INSERT INTO ledger (label) VALUES ('a')");
        } finally {
          await queryRunner.release();
        }
      };

      expect(await rolledBackWith('a', write)).toBe(joinsOnlyIn10());
    },
  );

  scenario(
    'A12',
    "a user's own QueryRunner with startTransaction() inside the transaction",
    change(
      '§5',
      '0.6 commits it separately; 1.0 makes it a savepoint that rolls back with the outer',
      { compat: '1.0' },
    ),
    async () => {
      const write = async () => {
        const queryRunner = ledger.dataSource.createQueryRunner();
        try {
          await queryRunner.startTransaction();
          await queryRunner.query("INSERT INTO ledger (label) VALUES ('a')");
          await queryRunner.commitTransaction();
        } finally {
          await queryRunner.release();
        }
      };

      expect(await rolledBackWith('a', write)).toBe(joinsOnlyIn10());
    },
  );

  scenario(
    'A33',
    "a user's own QueryRunner with connect() first leaves nothing behind in the driver",
    same,
    async () => {
      const driver = ledger.dataSource.driver as unknown as { connectedQueryRunners?: unknown[] };
      const connectedQueryRunners = driver.connectedQueryRunners ?? [];
      const write = async () => {
        const queryRunner = ledger.dataSource.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();
        await queryRunner.query("INSERT INTO ledger (label) VALUES ('a')");
        await queryRunner.commitTransaction();
        await queryRunner.release();
      };

      try {
        await runInTransaction(write);

        expect(await ledger.committedLabels()).toEqual(['a']);
        expect(connectedQueryRunners).toEqual([]);
      } finally {
        connectedQueryRunners.length = 0;
      }
    },
  );

  scenario(
    'A56',
    'a transaction on a QueryRunner created before the call keeps its own connection and commits',
    same,
    async () => {
      const queryRunner = ledger.dataSource.createQueryRunner();
      try {
        await expectToAbort(async () => {
          await ledger.write('outer');
          await queryRunner.manager.transaction((manager) =>
            manager.insert('Entry', { label: 'own connection' }),
          );
        });
      } finally {
        await queryRunner.release();
      }

      expect(await ledger.committedLabels()).toEqual(['own connection']);
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'A62',
    'a QueryRunner declared with `await using` joins the transaction and leaves it open',
    added('§5'),
    async () => {
      await runInTransaction(async () => {
        await writeWithDisposedQueryRunner('disposed');
        await ledger.write('after');
      });

      expect(await ledger.committedLabels()).toEqual(['after', 'disposed']);
    },
  );

  scenario(
    'A63',
    'a QueryRunner declared with `await using` inside a NESTED call rolls back with the outer transaction',
    added('§5'),
    async () => {
      await expectToAbort(async () => {
        await ledger.write('outer');
        await swallow(
          runInTransaction(() => writeWithDisposedQueryRunner('nested'), { propagation: 'nested' }),
        );
        await ledger.write('after');
      });

      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'A66',
    'a failed statement reaches the caller unchanged when its `await using` QueryRunner holds a savepoint',
    added('§5'),
    async () => {
      const failures: unknown[] = [];
      const failInsideSavepoint = async (queryRunner: QueryRunner) => {
        try {
          await queryRunner.startTransaction();
          await ledger.failWithDatabaseError();
        } catch (error) {
          failures.push(error);
          throw error;
        }
      };
      const failThenDispose = () => withDisposedQueryRunner(failInsideSavepoint);

      const outcome = runInTransaction(failThenDispose).catch((error: unknown) => error);

      expect(await outcome).toBe(failures[0]);
      expect(failures).toHaveLength(1);
    },
  );

  scenario(
    'A13',
    'the transaction touches a second registered DataSource after the default one',
    change(
      '§8',
      '0.6 autocommits the second database writes; 1.0 rejects at the first query on the second database (parked proposal 2 would keep 0.6 behaviour)',
    ),
    async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        await second.write('a');
        throw new Abort();
      });

      await forVersion({
        '0.6': () => expect(outcome).rejects.toBeInstanceOf(Abort),
        '1.0': () => expectTransactionalError(outcome),
      });
      expect(await ledger.committedLabels()).toEqual([]);
      expect(await second.committedLabels()).toEqual(byVersion({ '0.6': ['a'], '1.0': [] }));
    },
  );

  scenario(
    'A14',
    'a transaction with no DataSource named that only touches the second DataSource',
    change(
      '§8',
      "0.6 runs it on 'default', so the second database autocommits; 1.0 infers the second database",
    ),
    async () => {
      await expectToAbort(() => second.write('a'));

      expect(await second.committedLabels()).toEqual(byVersion({ '0.6': ['a'], '1.0': [] }));
    },
  );

  scenario(
    'A53',
    'parallel first queries on two DataSources: one is refused and nothing is saved in either',
    added('§8'),
    async () => {
      const outcome = runInTransaction(() => Promise.all([ledger.write('a'), second.write('b')]));

      await expectTransactionalError(outcome, 'CrossDatabaseError');
      expect(await ledger.committedLabels()).toEqual([]);
      expect(await second.committedLabels()).toEqual([]);
    },
  );

  scenario('A15', 'a named DataSource runs the transaction on that database', same, async () => {
    await expectToAbort(() => second.write('a'), { dataSource: 'second' });

    expect(await second.committedLabels()).toEqual([]);
  });

  scenario(
    'A16',
    'a named scope on the second DataSource inside a transaction on the first runs its own transaction',
    same,
    async () => {
      await expectToAbort(async () => {
        await ledger.write('outer');
        await runInTransaction(() => second.write('a'), { dataSource: 'second' });
        expect(await second.isCommitted('a')).toBe(true);
      });

      expect(await ledger.committedLabels()).toEqual([]);
      expect(await second.committedLabels()).toEqual(['a']);
    },
  );

  scenario(
    'A17',
    'inside a named scope on the second DataSource, queries on the first still join the outer transaction',
    same,
    async () => {
      await expectToAbort(async () => {
        await ledger.write('outer');
        await runInTransaction(
          async () => {
            await second.write('a');
            await ledger.write('inner');
          },
          { dataSource: 'second' },
        );
      });

      expect(await ledger.committedLabels()).toEqual([]);
      expect(await second.committedLabels()).toEqual(['a']);
    },
  );

  scenario(
    'A54',
    'a NOT_SUPPORTED call named on the second DataSource leaves the transaction on the first active',
    same,
    async () => {
      const writeToBoth = async () => {
        await second.write('a');
        await runInTransaction(() => ledger.write('inner'));
      };

      await expectToAbort(async () => {
        await ledger.write('outer');
        await runInTransaction(writeToBoth, { propagation: 'notSupported', dataSource: 'second' });
      });

      expect(await ledger.committedLabels()).toEqual([]);
      expect(await second.committedLabels()).toEqual(['a']);
    },
  );

  scenario(
    'A68',
    'with a second DataSource registered, REQUIRED joins a transaction with a stricter isolation level requested',
    change(
      '§6',
      '0.6 silently keeps the outer level; 1.0 rejects with an isolation mismatch error',
    ),
    async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('outer');

        return runInTransaction(readIsolation, { isolationLevel: 'serializable' });
      });

      await forVersion({
        '0.6': () => expect(outcome).resolves.toBe(database.defaultIsolation),
        '1.0': () => expectIsolationMismatchIn(outcome),
      });
      expect(await ledger.committedLabels()).toEqual(byVersion({ '0.6': ['outer'], '1.0': [] }));
    },
    { onlyOn: 'isolationStricterThanDefault' },
  );

  scenario(
    'A69',
    'with a second DataSource registered, the stricter level is also refused when the inner call runs the first query',
    change(
      '§6',
      '0.6 silently keeps the outer level; 1.0 rejects with an isolation mismatch error',
    ),
    async () => {
      const outcome = runInTransaction(() =>
        runInTransaction(readIsolation, { isolationLevel: 'serializable' }),
      );

      await forVersion({
        '0.6': () => expect(outcome).resolves.toBe(database.defaultIsolation),
        '1.0': () => expectIsolationMismatchIn(outcome),
      });
    },
    { onlyOn: 'isolationStricterThanDefault' },
  );

  scenario(
    'A71',
    'with a second DataSource registered, dataSource.transaction() with a stricter level is refused as the first query of a transaction',
    added('§6'),
    async () => {
      const outcome = runInTransaction(() =>
        ledger.dataSource.transaction('SERIALIZABLE', readIsolation),
      );

      await expectTransactionalError(outcome, 'IsolationLevelMismatchError');
    },
    { onlyOn: 'isolationStricterThanDefault' },
  );

  scenario(
    'A72',
    'with a second DataSource registered, MANDATORY with a stricter level is refused as the first query of a transaction',
    added('§6'),
    async () => {
      const outcome = runInTransaction(() =>
        runInTransaction(readIsolation, {
          propagation: 'mandatory',
          isolationLevel: 'serializable',
        }),
      );

      await expectIsolationMismatchIn(outcome);
    },
    { onlyOn: 'isolationStricterThanDefault' },
  );

  scenario(
    'A67',
    'with a stricter level, REQUIRES_NEW is refused when its query joins the outer transaction on the other DataSource',
    added('§6'),
    async () => {
      const readIsolationAfterOwnWrite = async () => {
        await second.write('own');

        return readIsolation();
      };

      const outcome = runInTransaction(async () => {
        await ledger.write('outer');

        return runInTransaction(readIsolationAfterOwnWrite, {
          propagation: 'requiresNew',
          isolationLevel: 'serializable',
        });
      });

      await expectTransactionalError(outcome, 'IsolationLevelMismatchError');
      expect(await second.committedLabels()).toEqual([]);
    },
    { onlyOn: 'isolationStricterThanDefault' },
  );

  scenario(
    'A70',
    'an inner call with a stricter level that only touches the second DataSource runs its own transaction at that level',
    added('§6'),
    async () => {
      const isolation = await runInTransaction(async () => {
        await ledger.write('outer');

        return runInTransaction(() => second.currentIsolation(), {
          isolationLevel: 'serializable',
        });
      });

      expect(isolation).toBe('serializable');
    },
    { onlyOn: 'isolationStricterThanDefault' },
  );

  scenario(
    'A18',
    'a DataSource enabled with implicit: false runs without a transaction in a plain scope',
    added('§8'),
    async () => {
      subject.enableTransactional(second.dataSource, 'second', { implicit: false });
      try {
        await expectToAbort(async () => {
          await ledger.write('outer');
          await second.write('a');
        });
      } finally {
        subject.enableTransactional(second.dataSource, 'second');
      }

      expect(await ledger.committedLabels()).toEqual([]);
      expect(await second.committedLabels()).toEqual(['a']);
    },
  );

  scenario(
    'A19',
    'a named scope on the second DataSource before the plain outer scope has queried runs its own transaction',
    same,
    async () => {
      await expectToAbort(async () => {
        await runInTransaction(() => second.write('a'), { dataSource: 'second' });
        await ledger.write('outer');
      });

      expect(await ledger.committedLabels()).toEqual([]);
      expect(await second.committedLabels()).toEqual(['a']);
    },
  );

  scenario(
    'A20',
    'a plain call inside a named scope joins the transaction of each DataSource it queries',
    same,
    async () => {
      await expectToAbort(async () => {
        await ledger.write('outer');
        await runInTransaction(
          () =>
            runInTransaction(async () => {
              await ledger.write('inner');
              await second.write('a');
            }),
          { dataSource: 'second' },
        );
      });

      expect(await ledger.committedLabels()).toEqual([]);
      expect(await second.committedLabels()).toEqual(['a']);
    },
  );

  scenario(
    'A21',
    'dataSource.transaction() calls nested inside each other and run one after another',
    added('§5'),
    async () => {
      await runInTransaction(async () => {
        await ledger.dataSource.transaction(async (manager) => {
          await manager.insert('Entry', { label: 'a' });
          await swallow(
            ledger.dataSource.transaction(async (inner) => {
              await inner.insert('Entry', { label: 'b' });
              throw new Abort();
            }),
          );
          await ledger.dataSource.transaction((inner) => inner.insert('Entry', { label: 'c' }));
        });
      });

      expect(await ledger.committedLabels()).toEqual(['a', 'c']);
    },
  );

  scenario(
    'A22',
    "dataSource.transaction() inside a user's own QueryRunner savepoint",
    added('§5'),
    async () => {
      await runInTransaction(async () => {
        const queryRunner = ledger.dataSource.createQueryRunner();
        await queryRunner.startTransaction();
        await queryRunner.query("INSERT INTO ledger (label) VALUES ('a')");
        await ledger.dataSource.transaction((manager) => manager.insert('Entry', { label: 'b' }));
        await queryRunner.rollbackTransaction();
        await ledger.write('c');
      });

      expect(await ledger.committedLabels()).toEqual(['c']);
    },
  );

  scenario(
    'A23',
    'dataSource.transaction() after a helper function opened a savepoint on a QueryRunner',
    added('§5'),
    async () => {
      await runInTransaction(async () => {
        const queryRunner = ledger.dataSource.createQueryRunner();
        const openSavepointWithRow = async () => {
          await queryRunner.startTransaction();
          await queryRunner.query("INSERT INTO ledger (label) VALUES ('a')");
        };

        await openSavepointWithRow();
        await ledger.dataSource.transaction((manager) => manager.insert('Entry', { label: 'b' }));
        await queryRunner.commitTransaction();
      });

      expect(await ledger.committedLabels()).toEqual(['a', 'b']);
    },
  );

  scenario(
    'A24',
    "a QueryRunner's manager keeps working after a helper function opened its savepoint",
    added('§5'),
    async () => {
      await runInTransaction(async () => {
        const queryRunner = ledger.dataSource.createQueryRunner();
        const openSavepointWithRow = async () => {
          await queryRunner.startTransaction();
          await queryRunner.manager.insert('Entry', { label: 'a' });
        };

        await openSavepointWithRow();
        await queryRunner.manager.insert('Entry', { label: 'b' });
        await queryRunner.commitTransaction();
      });

      expect(await ledger.committedLabels()).toEqual(['a', 'b']);
    },
  );

  scenario(
    'A25',
    'a plain call with a stricter isolation level that only touches another DataSource runs its own transaction',
    added('§6'),
    async () => {
      await runInTransaction(
        async () => {
          await ledger.write('outer');
          await runInTransaction(() => second.write('a'), { isolationLevel: 'serializable' });
        },
        { dataSource: 'default' },
      );

      expect(await ledger.committedLabels()).toEqual(['outer']);
      expect(await second.committedLabels()).toEqual(['a']);
    },
  );

  scenario(
    'A26',
    'a failed NESTED call that left a QueryRunner savepoint open rolls back and the outer still commits',
    added('§6'),
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(
          runInTransaction(
            async () => {
              const queryRunner = ledger.dataSource.createQueryRunner();
              await queryRunner.startTransaction();
              await queryRunner.manager.insert('Entry', { label: 'inner' });
              throw new Abort();
            },
            { propagation: 'nested' },
          ),
        );
      });

      expect(await ledger.committedLabels()).toEqual(['outer']);
    },
  );

  scenario(
    'A27',
    "a QueryRunner's rollback after an earlier failed startTransaction() still rolls back",
    added('§5'),
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        const queryRunner = ledger.dataSource.createQueryRunner();
        await swallow(queryRunner.startTransaction('SERIALIZABLE'));

        await queryRunner.startTransaction();
        await queryRunner.manager.insert('Entry', { label: 'undone' });
        await queryRunner.rollbackTransaction();
      });

      expect(await ledger.committedLabels()).toEqual(['outer']);
    },
    { onlyOn: 'isolationStricterThanDefault' },
  );

  scenario(
    'A28',
    "a QueryRunner's commit after a failed inner startTransaction() commits its open savepoint",
    added('§5'),
    async () => {
      await runInTransaction(async () => {
        const queryRunner = ledger.dataSource.createQueryRunner();
        await queryRunner.startTransaction();
        await queryRunner.manager.insert('Entry', { label: 'kept' });
        await swallow(queryRunner.startTransaction('SERIALIZABLE'));

        await queryRunner.commitTransaction();
      });

      expect(await ledger.committedLabels()).toEqual(['kept']);
    },
    { onlyOn: 'isolationStricterThanDefault' },
  );

  scenario(
    'A29',
    "a QueryRunner's first use asking for a stricter isolation level is rejected with two DataSources enabled",
    added('§6'),
    async () => {
      const outcome = runInTransaction(async () => {
        const queryRunner = ledger.dataSource.createQueryRunner();
        await queryRunner.startTransaction('SERIALIZABLE');
      });

      await expectTransactionalError(outcome, 'IsolationLevelMismatchError');
    },
    { onlyOn: 'isolationStricterThanDefault' },
  );

  scenario(
    'A30',
    'a BEGIN that fails after the database started the transaction leaves no transaction open on the connection',
    added('§5'),
    async () => {
      failNextTransactionStart();
      await expect(runInTransaction(() => ledger.write('a'))).rejects.toMatchObject({
        cause: expect.any(SubscriberFailure),
      });

      await ledger.write('outside');

      expect(await ledger.isCommitted('outside')).toBe(true);
    },
  );

  scenario(
    'A64',
    'a BEGIN whose isolation level the database refuses leaves no transaction open on the connection',
    added('§5'),
    async () => {
      database.refuseNextIsolationLevel();
      const refused = runInTransaction(() => ledger.write('a'), { isolationLevel: 'serializable' });
      await expectTransactionalError(refused, 'TransactionBeginError');

      await ledger.write('outside');

      expect(await ledger.committedLabels()).toEqual(['outside']);
    },
    { onlyOn: 'abortsTransactionOnStatementError' },
  );

  scenario(
    'A65',
    'a BEGIN that fails on the one SQLite connection leaves a transaction opened with raw SQL alone',
    added('§5'),
    async () => {
      await ledger.dataSource.query('BEGIN');
      await ledger.dataSource.query("INSERT INTO ledger (label) VALUES ('raw')");

      await expectTransactionalError(
        runInTransaction(() => ledger.write('a')),
        'TransactionBeginError',
      );
      await ledger.dataSource.query('COMMIT');
      await runInTransaction(() => ledger.write('next'));

      expect(await ledger.committedLabels()).toEqual(['next', 'raw']);
    },
    { notOn: 'connectionPool' },
  );

  scenario(
    'A31',
    'a savepoint that fails after the database created it is rolled back and the outer still commits',
    added('§5'),
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        failNextTransactionStart();
        await expect(
          ledger.dataSource.transaction((manager) => manager.insert('Entry', { label: 'inner' })),
        ).rejects.toBeInstanceOf(SubscriberFailure);
      });

      expect(await ledger.committedLabels()).toEqual(['outer']);
    },
  );

  scenario(
    'A32',
    'when undoing a failed savepoint also fails, the caller still gets the original error',
    added('§5'),
    async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        failNextTransactionStart();
        failNextTransactionRollback();
        await ledger.dataSource.transaction((manager) =>
          manager.insert('Entry', { label: 'inner' }),
        );
      });

      await expect(outcome).rejects.toMatchObject({ message: 'start' });
    },
  );

  scenario(
    'A55',
    'when rolling back a failed NESTED call also fails, the caller still gets the original error',
    added('§5'),
    async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        failNextTransactionRollback();
        await writeThenFailWith(ledger, 'nested', 'inner');
      });

      await expect(outcome).rejects.toBeInstanceOf(Abort);
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'A57',
    "dataSource.manager.queryRunner inside the transaction is the transaction's query runner",
    same,
    async () => {
      const write = async () => {
        const { queryRunner } = ledger.dataSource.manager;
        expect(queryRunner?.isTransactionActive).toBe(true);
        expect(ledger.dataSource.manager.queryRunner).toBe(queryRunner);

        await queryRunner?.query("INSERT INTO ledger (label) VALUES ('a')");
      };

      expect(await rolledBackWith('a', write)).toBe(true);
    },
  );

  scenario(
    'A58',
    'dataSource.manager.queryRunner is empty outside a transaction',
    same,
    async () => {
      expect(ledger.dataSource.manager.queryRunner).toBeUndefined();

      await runInTransaction(() => ledger.write('a'));

      expect(ledger.dataSource.manager.queryRunner).toBeUndefined();
    },
  );

  scenario(
    'A59',
    'a repository and a query builder first created inside a transaction keep working after it',
    added('§5'),
    async () => {
      const manager = ledger.dataSource.createEntityManager();
      const { repository, builder } = await runInTransaction(async () => {
        await manager.query('SELECT 1');

        return {
          repository: manager.getRepository('Entry'),
          builder: manager.createQueryBuilder().insert().into('ledger').values({ label: 'b' }),
        };
      });

      await repository.insert({ label: 'a' });
      await builder.execute();

      expect(await ledger.committedLabels()).toEqual(['a', 'b']);
    },
  );

  scenario(
    'A60',
    'an EntityManager keeps a query runner that user code puts on it',
    added('§5'),
    async () => {
      const manager = ledger.dataSource.createEntityManager();
      const queryRunner = ledger.dataSource.createQueryRunner();
      try {
        Object.assign(manager, { queryRunner });

        expect(manager.queryRunner).toBe(queryRunner);
      } finally {
        await queryRunner.release();
      }
    },
  );

  scenario(
    'A61',
    'reading the query runner of a DataSource without querying it leaves the call part of the outer transaction',
    added('§8'),
    async () => {
      const committed = vi.fn();

      await expectToAbort(async () => {
        await ledger.write('outer');
        await runInTransaction(async () => {
          afterCommit(committed);
          expect(second.dataSource.manager.queryRunner).toBeDefined();
        });
      });

      expect(committed).not.toHaveBeenCalled();
    },
  );

  scenario(
    'A73',
    'a hook registered after createQueryRunner() on another DataSource runs when that transaction commits',
    added('§8'),
    async () => {
      const committed = vi.fn();

      await expectToAbort(async () => {
        await ledger.write('outer');
        await runInTransaction(async () => {
          const queryRunner = second.dataSource.createQueryRunner();
          afterCommit(committed);
          await queryRunner.query("INSERT INTO ledger (label) VALUES ('inner')");
        });
      });

      expect(await second.committedLabels()).toEqual(['inner']);
      expect(committed).toHaveBeenCalledTimes(1);
    },
  );

  scenario(
    'A74',
    'with a second DataSource registered, a stricter level is also refused for a query runner that the outer call has read before',
    added('§6'),
    async () => {
      const readRunner = () => ledger.dataSource.manager.queryRunner;

      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        await readRunner()?.query('SELECT 1');
        await runInTransaction(async () => readRunner()?.query('SELECT 1'), {
          isolationLevel: 'serializable',
        });
      });

      await expectTransactionalError(outcome, 'IsolationLevelMismatchError');
    },
    { onlyOn: 'isolationStricterThanDefault' },
  );
});

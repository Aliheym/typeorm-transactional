import { Writable } from 'node:stream';
import type { EntityManager, EntitySubscriberInterface, QueryRunner } from 'typeorm';
import { afterEach, describe, expect, it } from 'vitest';

import { enableTransactional, runInTransaction as runInCoreTransaction } from '../../src';
import {
  IsolationLevel,
  initializeTransactionalContext,
  type LegacyBehaviour,
  Propagation,
  runInTransaction,
  runOnTransactionCommit,
} from '../../src/compat';
import { database, databaseHas } from './support/database';
import { createLatch, nextMacrotask } from './support/latch';
import {
  failNextTransactionStart,
  SubscriberFailure,
  useLedgers,
  withSubscriber,
} from './support/ledger';
import {
  Abort,
  expectTransactionalError,
  expectUnexpectedRollback,
  swallow,
} from './support/outcomes';
import { subject } from './support/subject';

const everyLegacyBehaviour: LegacyBehaviour = {
  backgroundHooks: true,
  commitAfterCaughtFailure: true,
  ignoreIsolationMismatch: true,
  allowLateWork: true,
  assumeDefaultDataSource: true,
};

const switchOff = (behaviour: keyof LegacyBehaviour) =>
  initializeTransactionalContext({ legacy: { [behaviour]: false } });

const fail = async () => {
  throw new Abort();
};

describe.runIf(subject.name === 'compat')('typeorm-transactional/compat', () => {
  const { default: ledger, second } = useLedgers('default', 'second');

  afterEach(() => {
    initializeTransactionalContext({ legacy: everyLegacyBehaviour });
  });

  describe('with one legacy behaviour switched off', () => {
    it('backgroundHooks: the call waits for its hooks', async () => {
      switchOff('backgroundHooks');
      const events: string[] = [];

      await runInTransaction(async () => {
        runOnTransactionCommit(async () => {
          await nextMacrotask();
          events.push('commit');
        });
      });
      events.push('resolved');

      expect(events).toEqual(['commit', 'resolved']);
    });

    it('commitAfterCaughtFailure: a caught inner failure rolls back and rejects', async () => {
      switchOff('commitAfterCaughtFailure');

      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(runInTransaction(fail));
      });

      await expectUnexpectedRollback(outcome);
      expect(await ledger.committedLabels()).toEqual([]);
    });

    it.runIf(databaseHas('abortsTransactionOnStatementError'))(
      'commitAfterCaughtFailure: a caught statement failure rejects instead of losing the writes',
      async () => {
        switchOff('commitAfterCaughtFailure');

        const outcome = runInTransaction(async () => {
          await ledger.write('outer');
          await swallow(ledger.failWithDatabaseError());
        });

        await expectUnexpectedRollback(outcome);
      },
    );

    it.runIf(databaseHas('isolationStricterThanDefault'))(
      'ignoreIsolationMismatch: joining a weaker transaction rejects',
      async () => {
        switchOff('ignoreIsolationMismatch');

        const outcome = runInTransaction(() =>
          runInTransaction(() => ledger.write('inner'), {
            isolationLevel: IsolationLevel.SERIALIZABLE,
          }),
        );

        await expectTransactionalError(outcome, 'IsolationLevelMismatchError');
      },
    );

    it('allowLateWork: a query and a hook after the transaction finished are rejected', async () => {
      switchOff('allowLateWork');
      const finished = createLatch();
      let lateWrite = Promise.resolve();
      let lateHook = Promise.resolve();

      await runInTransaction(async () => {
        lateWrite = finished.opened.then(() => ledger.write('late'));
        lateHook = finished.opened.then(() => runOnTransactionCommit(() => undefined));
      });
      finished.open();

      await Promise.all([
        expectTransactionalError(lateWrite, 'TransactionAlreadyFinishedError'),
        expectTransactionalError(lateHook, 'TransactionAlreadyFinishedError'),
      ]);
    });

    it('assumeDefaultDataSource: the call takes the DataSource it queries first', async () => {
      switchOff('assumeDefaultDataSource');

      const outcome = runInTransaction(async () => {
        await second.write('a');
        throw new Abort();
      });

      await expect(outcome).rejects.toBeInstanceOf(Abort);
      expect(await second.committedLabels()).toEqual([]);
    });

    it.runIf(database.dialect === 'postgres')(
      'assumeDefaultDataSource: a caught commit failure on another DataSource still commits',
      async () => {
        switchOff('assumeDefaultDataSource');
        await second.dataSource.query(
          'CREATE TABLE claims (label text UNIQUE DEFERRABLE INITIALLY DEFERRED)',
        );
        const failAtCommit = () =>
          second.dataSource.query("INSERT INTO claims (label) VALUES ('a'), ('a')");

        await runInTransaction(async () => {
          await ledger.write('outer');
          await expect(runInTransaction(failAtCommit)).rejects.toThrow(/claims/);
        });

        expect(await ledger.committedLabels()).toEqual(['outer']);
      },
    );

    it('assumeDefaultDataSource: a caught inner failure still commits', async () => {
      switchOff('assumeDefaultDataSource');

      await runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(runInTransaction(fail));
      });

      expect(await ledger.committedLabels()).toEqual(['outer']);
    });
  });

  describe('work that outlives its transaction', () => {
    it('drops a late hook, like 0.x', async () => {
      const finished = createLatch();
      let ran = false;
      let lateHook = Promise.resolve();

      await runInTransaction(async () => {
        lateHook = finished.opened.then(() =>
          runOnTransactionCommit(() => {
            ran = true;
          }),
        );
      });
      finished.open();
      await lateHook;
      await nextMacrotask();

      expect(ran).toBe(false);
    });

    it.runIf(databaseHas('connectionPool'))(
      'runs a query left over from a NESTED call outside the transaction that is still open',
      async () => {
        const outcome = runInTransaction(async () => {
          const nestedReturned = createLatch();
          let lateWrite = Promise.resolve();

          await runInTransaction(
            async () => {
              await ledger.write('nested');
              lateWrite = nestedReturned.opened.then(() => ledger.write('late'));
            },
            { propagation: Propagation.NESTED },
          );
          nestedReturned.open();
          await lateWrite;
          throw new Abort();
        });

        await expect(outcome).rejects.toBeInstanceOf(Abort);
        expect(await ledger.committedLabels()).toEqual(['late']);
      },
    );

    describe('with a query runner it got before the end', () => {
      const runAfterEnd = async <T>(
        lateWork: (runner: QueryRunner) => Promise<T>,
        useBeforeEnd: (runner: QueryRunner) => unknown = () => undefined,
      ) => {
        const finished = createLatch();
        let late: Promise<T> | undefined;

        await runInTransaction(async () => {
          const runner = ledger.dataSource.createQueryRunner();
          await ledger.write('outer');
          useBeforeEnd(runner);
          late = finished.opened.then(() => lateWork(runner)).finally(() => runner.release());
        });
        finished.open();

        return late;
      };

      it('a read that TypeORM splits into two queries sees the committed rows', async () => {
        let listener: Promise<[unknown[], number]> | undefined;

        await runInTransaction(async () => {
          await ledger.write('outer');
          listener = ledger.repository.findAndCount({ take: 1 });
        });

        expect(await listener).toMatchObject([[{ label: 'outer' }], 1]);
      });

      it.runIf(databaseHas('connectionPool'))(
        'changing a saved row commits in a transaction of its own',
        async () => {
          let listener: Promise<unknown> | undefined;

          await runInTransaction(async () => {
            const entry = await ledger.repository.save({ label: 'outer' });
            listener = ledger.repository.save({ id: entry.id, label: 'changed' });
          });
          await listener;

          expect(await ledger.committedLabels()).toEqual(['changed']);
        },
      );

      it.runIf(databaseHas('connectionPool'))('a late transaction can be rolled back', async () => {
        await runAfterEnd(async (runner) => {
          await runner.startTransaction();
          await runner.manager.insert('Entry', { label: 'late' });
          expect(runner.isTransactionActive).toBe(true);
          await runner.rollbackTransaction();
          expect(runner.isTransactionActive).toBe(false);
        });

        expect(await ledger.committedLabels()).toEqual(['outer']);
      });

      it('late work gives its connections back', async () => {
        const labels = Array.from({ length: 30 }, (_, index) => `late ${index}`);

        for (const label of labels) {
          await runInTransaction(async () => {
            void ledger.repository.findAndCount();
          });
          await ledger.write(label);
        }

        expect(await ledger.committedLabels()).toHaveLength(30);
      });

      it.runIf(databaseHas('queryStreams'))('a late stream can be read to its end', async () => {
        const labels = await runAfterEnd(async (runner) => {
          const seen: string[] = [];
          const stream = await runner.stream('SELECT label FROM ledger');
          for await (const { label } of stream) seen.push(label);

          return seen;
        });

        expect(labels).toEqual(['outer']);
      });

      it.runIf(databaseHas('connectionPool'))(
        'a late transaction that fails to start leaves its connection clean',
        async () => {
          const outcome = runAfterEnd((runner) => {
            failNextTransactionStart();

            return runner.manager.save('Entry', { label: 'late' });
          });

          await expect(outcome).rejects.toBeInstanceOf(SubscriberFailure);
          await Promise.all(['a', 'b', 'c'].map((label) => ledger.write(label)));
          expect(await ledger.committedLabels()).toEqual(['a', 'b', 'c', 'outer']);
        },
      );

      it.each<[string, (use: (manager: EntityManager) => void) => Promise<unknown>]>([
        [
          'a manager of dataSource.transaction()',
          (use) => ledger.dataSource.transaction(async (manager) => use(manager)),
        ],
        [
          'a query runner that was released',
          async (use) => {
            const runner = ledger.dataSource.createQueryRunner();
            use(runner.manager);
            await runner.release();
          },
        ],
      ])('%s is not usable after the end', async (_, provideManager) => {
        const finished = createLatch();
        let late: Promise<unknown> = Promise.resolve();

        await runInTransaction(() =>
          provideManager((manager) => {
            late = finished.opened.then(() => manager.insert('Entry', { label: 'late' }));
          }),
        );
        finished.open();

        await expectTransactionalError(late, 'TransactionAlreadyFinishedError');
      });

      it('a write that relied on the transaction does not go on without it', async () => {
        const outcome = runAfterEnd(
          async (runner) => {
            await runner.manager.insert('Entry', { label: 'late' });
          },
          (runner) => runner.isTransactionActive,
        );

        await expectTransactionalError(outcome, 'TransactionAlreadyFinishedError');
        expect(await ledger.committedLabels()).toEqual(['outer']);
      });

      it.runIf(databaseHas('connectionPool'))(
        'works from inside a nested part of a newer transaction',
        async () => {
          await runAfterEnd(async (runner) => {
            const newer = runInTransaction(() =>
              ledger.dataSource.transaction(async () => {
                await runner.manager.insert('Entry', { label: 'late' });
                throw new Abort();
              }),
            );
            await expect(newer).rejects.toBeInstanceOf(Abort);
          });

          expect(await ledger.committedLabels()).toEqual(['late', 'outer']);
        },
      );

      it('a subscriber that writes with it during the commit is rejected instead of waiting forever', async () => {
        let writeDuringCommit: Promise<unknown> | undefined;
        let runner: QueryRunner | undefined;
        const subscriber: EntitySubscriberInterface = {
          beforeTransactionCommit: () => {
            writeDuringCommit = runner?.manager.insert('Entry', { label: 'late' });

            return writeDuringCommit;
          },
        };

        await withSubscriber(ledger, subscriber, async () => {
          const outcome = runInTransaction(async () => {
            runner = ledger.dataSource.createQueryRunner();
            await ledger.write('outer');
          });

          await expectTransactionalError(outcome, 'TransactionAlreadyFinishedError');
        });
      });

      it.runIf(databaseHas('queryStreams'))(
        'a stream reader that writes with it after the call returned does not block the call',
        async () => {
          await ledger.write('row');
          let write: Promise<unknown> = Promise.resolve();

          await runInTransaction(async () => {
            const runner = ledger.dataSource.createQueryRunner();
            const stream = await runner.stream('SELECT label FROM ledger');
            const sink = new Writable({
              objectMode: true,
              write: (_row, _encoding, done) => {
                write = nextMacrotask().then(() =>
                  runner.manager.insert('Entry', { label: 'late' }),
                );
                write.then(
                  () => done(),
                  () => done(),
                );
              },
            });
            stream.pipe(sink);
          });

          await Promise.allSettled([write]);
          await ledger.write('next');
          expect(await ledger.isCommitted('next')).toBe(true);
        },
      );

      it.runIf(databaseHas('connectionPool'))(
        'a save that nobody waited for keeps what its subscriber writes',
        async () => {
          const subscriber: EntitySubscriberInterface = {
            afterInsert: ({ entity, queryRunner }) => {
              if (entity?.label === 'unawaited') {
                return queryRunner.query("INSERT INTO ledger (label) VALUES ('audit')");
              }
            },
          };
          let save: Promise<unknown> | undefined;

          await withSubscriber(ledger, subscriber, async () => {
            await runInTransaction(async () => {
              await ledger.write('outer');
              save = ledger.repository.save({ label: 'unawaited' });
            });
            await save;
          });

          expect(await ledger.committedLabels()).toEqual(['audit', 'outer', 'unawaited']);
        },
      );

      it.runIf(databaseHas('connectionPool'))(
        'keeps the data of a save for its subscribers',
        async () => {
          const seen: [string, unknown][] = [];
          const subscriber: EntitySubscriberInterface = {
            afterUpdate: ({ entity, queryRunner }) => {
              seen.push([entity?.label, queryRunner.data]);
            },
          };
          let listener: Promise<unknown> | undefined;

          await withSubscriber(ledger, subscriber, async () => {
            await runInTransaction(async () => {
              const entry = await ledger.repository.save({ label: 'outer' });
              const other = await ledger.repository.save({ label: 'other' });
              listener = Promise.all([
                ledger.repository.save({ id: entry.id, label: 'changed' }, { data: { userId: 7 } }),
                ledger.repository.save({ id: other.id, label: 'other changed' }),
              ]);
            });
            await listener;
          });

          expect(Object.fromEntries(seen)).toEqual({ changed: { userId: 7 }, 'other changed': {} });
        },
      );

      it.runIf(!databaseHas('connectionPool'))(
        'a late transaction is rejected, and leaves a call on the only connection alone',
        async () => {
          await runAfterEnd((runner) =>
            runInTransaction(async () => {
              await ledger.write('newer');
              const refused = runner.manager.transaction(() => Promise.resolve());
              await expectTransactionalError(refused, 'TransactionAlreadyFinishedError');
              await runner.release();
              await ledger.write('still inside');
            }),
          );

          expect(await ledger.committedLabels()).toEqual(['newer', 'outer', 'still inside']);
        },
      );

      it.runIf(databaseHas('connectionPool'))(
        'two saves at the end of a call that rolls back never save a part of each other',
        async () => {
          await ledger.write('one');
          await ledger.write('two');
          const [one, two] = await ledger.repository.find({ order: { id: 'ASC' } });
          const saves: Promise<unknown>[] = [];

          const outcome = runInTransaction(async () => {
            await ledger.write('outer');
            saves.push(
              ledger.repository.save([{ label: 'A1' }, { id: two?.id, label: 'A2' }]),
              ledger.repository.save({ id: one?.id, label: 'B' }),
            );
            for (const save of saves) save.catch(() => undefined);
            await ledger.repository.count();
            throw new Abort();
          });

          await expect(outcome).rejects.toBeInstanceOf(Abort);
          await Promise.allSettled(saves);

          const labels = await ledger.committedLabels();
          expect(labels.includes('A2')).toBe(labels.includes('A1'));
        },
      );

      it('the rest of an unawaited dataSource.transaction() is rejected', async () => {
        const firstHalfDone = createLatch();
        const finished = createLatch();
        let late: Promise<unknown> = Promise.resolve();

        const outcome = runInTransaction(async () => {
          late = ledger.dataSource.transaction(async (manager) => {
            await manager.insert('Entry', { label: 'first half' });
            firstHalfDone.open();
            await finished.opened;
            await manager.insert('Entry', { label: 'second half' });
          });
          late.catch(() => undefined);
          await firstHalfDone.opened;
        });

        await expectTransactionalError(outcome, 'UnfinishedSavepointError');
        finished.open();
        await expect(late).rejects.toThrow();
        expect(await ledger.committedLabels()).toEqual([]);
      });

      it.runIf(databaseHas('connectionPool'))('two late saves share a transaction', async () => {
        await runAfterEnd((runner) =>
          Promise.all(['late 1', 'late 2'].map((label) => runner.manager.save('Entry', { label }))),
        );

        expect(await ledger.committedLabels()).toEqual(['late 1', 'late 2', 'outer']);
      });

      it('looks released after the end until it is used, so a lazy relation takes its own', async () => {
        await runAfterEnd(async (runner) => {
          expect(runner.isReleased).toBe(true);
          await runner.query('SELECT 1');
          expect(runner.isReleased).toBe(false);
        });
      });

      it.runIf(databaseHas('connectionPool'))(
        'keeps what the app added to the data of its query runner',
        async () => {
          const seen: unknown[] = [];
          const subscriber: EntitySubscriberInterface = {
            afterInsert: ({ entity, queryRunner }) => {
              if (entity?.label === 'late') seen.push(queryRunner.data);
            },
          };

          await withSubscriber(ledger, subscriber, async () => {
            await runAfterEnd(
              (runner) => runner.manager.insert('Entry', { label: 'late' }),
              (runner) => {
                runner.data.userId = 7;
              },
            );
          });

          expect(seen).toEqual([{ userId: 7 }]);
        },
      );

      it('is rejected with allowLateWork switched off', async () => {
        switchOff('allowLateWork');

        const outcome = runAfterEnd((runner) => runner.manager.insert('Entry', { label: 'late' }));

        await expectTransactionalError(outcome, 'TransactionAlreadyFinishedError');
        expect(await ledger.committedLabels()).toEqual(['outer']);
      });
    });

    it('runs dataSource.transaction() in its own transaction', async () => {
      const finished = createLatch();
      let lateTransaction: Promise<unknown> = Promise.resolve();

      await runInTransaction(async () => {
        await ledger.write('outer');
        lateTransaction = finished.opened.then(() =>
          ledger.dataSource.transaction((manager) => manager.insert('Entry', { label: 'late' })),
        );
      });
      finished.open();
      await lateTransaction;

      expect(await ledger.committedLabels()).toEqual(['late', 'outer']);
    });
  });

  describe.runIf(!databaseHas('connectionPool'))('on a database with one connection', () => {
    it('rejects REQUIRES_NEW and NOT_SUPPORTED calls inside a transaction, unlike 0.x', async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');

        for (const propagation of [Propagation.REQUIRES_NEW, Propagation.NOT_SUPPORTED]) {
          const inner = runInTransaction(() => ledger.write('inner'), { propagation });
          await expectTransactionalError(inner, 'SingleConnectionError');
        }
      });

      expect(await ledger.committedLabels()).toEqual(['outer']);
    });
  });

  describe('next to code that already uses the 1.0 imports', () => {
    it('both join the same transaction', async () => {
      const outcome = runInTransaction(async () => {
        await runInCoreTransaction(() => ledger.write('core'));
        await runInTransaction(() => ledger.write('compat'));
        throw new Abort();
      });

      await expect(outcome).rejects.toBeInstanceOf(Abort);
      expect(await ledger.committedLabels()).toEqual([]);
    });

    it('a 0.x call joins a 1.0 call that has not queried yet', async () => {
      const outcome = runInCoreTransaction(async () => {
        await runInTransaction(() => ledger.write('compat'));
        throw new Abort();
      });

      await expect(outcome).rejects.toBeInstanceOf(Abort);
      expect(await ledger.committedLabels()).toEqual([]);
    });

    it('a 0.x call retries when its DataSource is enabled with retry', async () => {
      enableTransactional(ledger.dataSource, {
        retry: { attempts: 2, delay: 0, on: (error) => error instanceof Abort },
      });
      const committed: string[] = [];
      let attempt = 0;

      await runInTransaction(async () => {
        attempt += 1;
        const label = `attempt ${attempt}`;
        runOnTransactionCommit(() => committed.push(label));
        await ledger.write(label);
        if (attempt === 1) throw new Abort();
      });
      await nextMacrotask();
      enableTransactional(ledger.dataSource);

      expect(committed).toEqual(['attempt 2']);
      expect(await ledger.committedLabels()).toEqual(['attempt 2']);
    });

    it('a caught failure of a 1.0 call rolls the transaction back', async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(runInCoreTransaction(fail));
      });

      await expectUnexpectedRollback(outcome);
      expect(await ledger.committedLabels()).toEqual([]);
    });
  });
});

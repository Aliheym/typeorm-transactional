import { describe, expect } from 'vitest';

import { added, scenario } from './support/intent';
import { createLatch } from './support/latch';
import { useLedgers } from './support/ledger';
import { expectToAbort, expectTransactionalError, swallow } from './support/outcomes';
import {
  type IsolationLevel,
  type Propagation,
  subject,
  type TransactionOptions,
} from './support/subject';

const { runInTransaction } = subject;

const { default: ledger, second } = useLedgers('default', 'second');

describe('enabling transactions on a DataSource', () => {
  scenario(
    'S01',
    'naming a DataSource that is not enabled rejects before running the function',
    added('§8'),
    async () => {
      let ran = false;

      await expectTransactionalError(
        runInTransaction(
          async () => {
            ran = true;
          },
          { dataSource: 'missing' },
        ),
        'UnknownDataSourceError',
      );
      expect(ran).toBe(false);
    },
  );

  scenario(
    'S02',
    'enabling the same DataSource again changes nothing (#53)',
    added('§5'),
    async () => {
      subject.enableTransactional(ledger.dataSource, 'default');
      subject.enableTransactional(ledger.dataSource, 'default');

      await expectToAbort(() => ledger.write('a'));

      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'S03',
    'a DataSource that is disabled again runs without a transaction',
    added('§8'),
    async () => {
      subject.disableTransactional(second.dataSource);
      try {
        await expectToAbort(() => second.write('a'));
      } finally {
        subject.enableTransactional(second.dataSource, 'second');
      }

      expect(await second.committedLabels()).toEqual(['a']);
    },
  );

  scenario(
    'S04',
    'transactions keep working after the DataSource is destroyed and initialized again (#51)',
    added('§5'),
    async () => {
      await second.dataSource.destroy();
      await second.dataSource.initialize();

      await expectToAbort(() => second.write('a'));

      expect(await second.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'S05',
    "committing the transaction's own query runner from inside the scope is refused",
    added('§5'),
    async () => {
      await expectToAbort(async () => {
        const queryRunner = ledger.dataSource.createQueryRunner();
        await queryRunner.query("INSERT INTO ledger (label) VALUES ('a')");
        await expectTransactionalError(
          queryRunner.commitTransaction(),
          'TransactionOwnershipError',
        );
      });

      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'S06',
    'returning while a savepoint started by user code is still open rolls back and rejects',
    added('§5'),
    async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        await ledger.dataSource.createQueryRunner().startTransaction();
        await ledger.write('in savepoint');
      });

      await expectTransactionalError(outcome, 'UnfinishedSavepointError');
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'S13',
    'returning before a dataSource.transaction() has finished rejects with a hint about the missing await',
    added('§5'),
    async () => {
      const callReturned = createLatch();
      const wrote = createLatch();
      let leftRunning: Promise<unknown> | undefined;
      const outcome = runInTransaction(async () => {
        await ledger.write('outer');
        leftRunning = ledger.dataSource.transaction(async (manager) => {
          await manager.insert('Entry', { label: 'inner' });
          wrote.open();
          await callReturned.opened;
        });
        await wrote.opened;
      });

      const error = await expectTransactionalError(outcome, 'UnfinishedSavepointError');
      callReturned.open();
      await swallow(leftRunning as Promise<unknown>);

      expect(error.message).toContain('await');
      expect(error.message).toContain('dataSource.transaction()');
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'S07',
    'a 0.x propagation spelling is rejected with the 1.0 spelling in the message',
    added('§8'),
    async () => {
      const error = await expectTransactionalError(
        runInTransaction(async () => undefined, { propagation: 'REQUIRES_NEW' as Propagation }),
        'InvalidOptionError',
      );

      expect(error.message).toContain("'requiresNew'");
    },
  );

  scenario(
    'S14',
    'an option name the library does not know is rejected before running the function',
    added('§8'),
    async () => {
      const misspelled = { isolation: 'serializable' } as TransactionOptions;

      const outcome = runInTransaction(() => ledger.write('a'), misspelled);

      await expectTransactionalError(outcome, 'InvalidOptionError');
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'S08',
    'a 0.x isolation spelling in the DataSource defaults is rejected when enabling',
    added('§8'),
    async () => {
      const enabling = async () =>
        subject.enableTransactional(ledger.dataSource, 'default', {
          isolationLevel: 'SERIALIZABLE' as IsolationLevel,
        });

      await expectTransactionalError(enabling(), 'InvalidOptionError');
    },
  );
});

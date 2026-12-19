import { describe, expect } from 'vitest';

import { useLedgers } from './support/ledger';
import { change, open, same, scenario } from './support/intent';
import { Abort, expectToAbort, swallow } from './support/outcomes';
import { runInTransaction } from './support/subject';

const { default: ledger, second } = useLedgers('default', 'second');

const rolledBackWith = async (label: string, write: () => Promise<unknown>) => {
  await expectToAbort(write);
  return !(await ledger.isCommitted(label));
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
    'an EntityManager captured before the transaction does not join it',
    change('§5', 'joins the transaction, like a boot-time repository'),
    async () => {
      const bootTimeManager = ledger.dataSource.manager;

      const write = () => bootTimeManager.insert('Entry', { label: 'a' });

      expect(await rolledBackWith('a', write)).toBe(false);
    },
  );

  scenario(
    'A09',
    'dataSource.transaction() inside runs a separate transaction that survives the outer rollback',
    change('§5', 'becomes a savepoint in the outer transaction and rolls back with it'),
    async () => {
      const write = () =>
        ledger.dataSource.transaction((manager) => manager.insert('Entry', { label: 'a' }));

      expect(await rolledBackWith('a', write)).toBe(false);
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
    'a QueryRunner created by user code inside the transaction uses its own connection',
    open(
      'should createQueryRunner() inside a transaction return the transaction runner (seam checks)?',
    ),
    async () => {
      const write = async () => {
        const queryRunner = ledger.dataSource.createQueryRunner();
        try {
          await queryRunner.query("INSERT INTO ledger (label) VALUES ('a')");
        } finally {
          await queryRunner.release();
        }
      };

      expect(await rolledBackWith('a', write)).toBe(false);
    },
  );

  scenario(
    'A12',
    'a second registered DataSource touched inside the transaction autocommits its writes',
    change('§8', 'touching a second database throws by default; crossDatabase: "allow" opts in'),
    async () => {
      expect(await rolledBackWith('a', () => second.write('a'))).toBe(true);
      expect(await second.committedLabels()).toEqual(['a']);
    },
  );

  scenario(
    'A13',
    'connectionName selects the DataSource the transaction runs on',
    change('§8', 'no connectionName: the database is inferred from the first query'),
    async () => {
      await expectToAbort(() => second.write('a'), { connectionName: 'second' });

      expect(await second.committedLabels()).toEqual([]);
    },
  );
});

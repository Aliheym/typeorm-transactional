import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect } from 'vitest';

import { database } from './support/database';
import { added, scenario } from './support/intent';
import { expectTransactionalError } from './support/outcomes';
import { subject } from './support/subject';

const { runInTransaction } = subject;

type LevelOfEveryTransaction = 'READ UNCOMMITTED' | 'SERIALIZABLE';

const databaseName = `semantics_data_source_isolation_${process.pid}`;

const dataSourceStartingAt = (isolationLevel: LevelOfEveryTransaction) => {
  const options = database.dataSourceOptions(databaseName);
  const optionsWithLevel = { ...options, isolationLevel };

  return new DataSource(optionsWithLevel);
};

const useDataSourceStartingAt = (level: LevelOfEveryTransaction) => {
  const dataSource = dataSourceStartingAt(level);
  const query = (sql: string) => dataSource.query(sql);

  beforeAll(async () => {
    await database.createDatabase(databaseName);
    await dataSource.initialize();
    subject.enableTransactional(dataSource, 'default');
  });

  afterAll(async () => {
    subject.disableTransactional(dataSource);
    await dataSource.destroy();
    await database.dropDatabase(databaseName);
  });

  return () => database.currentIsolation(query);
};

const { driver } = dataSourceStartingAt('SERIALIZABLE');
const typeormHasTheOption = 'supportedIsolationLevels' in driver;

describe.runIf(typeormHasTheOption)('an isolation level set on a TypeORM 1.x DataSource', () => {
  describe('stricter than the database default', () => {
    const currentIsolation = useDataSourceStartingAt('SERIALIZABLE');

    scenario(
      'I14',
      'a call may join asking for the level its DataSource gives every transaction',
      added('§6'),
      async () => {
        const outcome = runInTransaction(() =>
          runInTransaction(currentIsolation, { isolationLevel: 'serializable' }),
        );

        await expect(outcome).resolves.toBe('serializable');
      },
      { onlyOn: 'isolationStricterThanDefault' },
    );
  });

  describe('weaker than the database default', () => {
    const currentIsolation = useDataSourceStartingAt('READ UNCOMMITTED');

    scenario(
      'I15',
      'a call asking for more than its DataSource gives every transaction is refused',
      added('§6'),
      async () => {
        expect(await runInTransaction(currentIsolation)).toBe('readUncommitted');

        const outcome = runInTransaction(() =>
          runInTransaction(currentIsolation, { isolationLevel: database.defaultIsolation }),
        );

        await expectTransactionalError(outcome, 'IsolationLevelMismatchError');
      },
    );
  });
});

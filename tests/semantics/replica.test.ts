import { DataSource, type DataSourceOptions } from 'typeorm';
import { afterAll, beforeAll, describe, expect } from 'vitest';

import { database } from './support/database';
import { added, scenario } from './support/intent';
import { subject } from './support/subject';

const { runInTransaction } = subject;

const primaryName = `semantics_primary_${process.pid}`;
const replicaName = `semantics_replica_${process.pid}`;
let dataSource: DataSource;

const credentialsOf = (name: string) => {
  const {
    host,
    port,
    username,
    password,
    database: databaseName,
  } = database.dataSourceOptions(name) as DataSourceOptions & {
    host: string;
    port: number;
    username: string;
    password: string;
    database: string;
  };

  return { host, port, username, password, database: databaseName };
};

beforeAll(async () => {
  await database.createDatabase(primaryName);
  await database.createDatabase(replicaName);
  dataSource = new DataSource({
    ...database.dataSourceOptions(primaryName),
    replication: { master: credentialsOf(primaryName), slaves: [credentialsOf(replicaName)] },
  } as DataSourceOptions);
  await dataSource.initialize();
  subject.enableTransactional(dataSource, 'default', { replica: true } as never);
});

afterAll(async () => {
  await dataSource.destroy();
  subject.disableTransactional(dataSource);
  await database.dropDatabase(primaryName);
  await database.dropDatabase(replicaName);
});

const databaseInUse = () => database.currentDatabaseName((sql) => dataSource.query(sql));

describe('replica routing', () => {
  scenario(
    'I10',
    'with replica: true as a DataSource default, a read-write transaction stays on the primary',
    added('§6'),
    async () => {
      expect(await runInTransaction(databaseInUse)).toBe(primaryName);
    },
    { onlyOn: 'replication' },
  );

  scenario(
    'I11',
    'with replica: true as a DataSource default, a readOnly transaction runs on the replica',
    added('§6'),
    async () => {
      expect(await runInTransaction(databaseInUse, { readOnly: true })).toBe(replicaName);
    },
    { onlyOn: 'replication' },
  );
});

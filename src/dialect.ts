import type { DataSource, QueryRunner } from 'typeorm';

import type { IsolationLevel } from './options';

type DatabaseType = DataSource['options']['type'];

type Family = 'postgres' | 'mysql' | 'sqlite' | 'other';

const familyOf = (type: string): Family => {
  switch (type) {
    case 'postgres':
    case 'cockroachdb':
      return 'postgres';
    case 'mysql':
    case 'mariadb':
      return 'mysql';
    case 'sqlite':
    case 'better-sqlite3':
    case 'sqljs':
    case 'capacitor':
    case 'cordova':
    case 'expo':
    case 'nativescript':
    case 'react-native':
      return 'sqlite';
    default:
      return 'other';
  }
};

interface ReadOnlyStatements {
  beforeBegin?: string;
  afterBegin?: string;
}

const defaultIsolationLevelByFamily: Record<Family, IsolationLevel | undefined> = {
  postgres: 'readCommitted',
  mysql: 'repeatableRead',
  sqlite: 'serializable',
  other: undefined,
};

const readOnlyStatementsByFamily: Record<Family, ReadOnlyStatements | undefined> = {
  postgres: { afterBegin: 'SET TRANSACTION READ ONLY' },
  mysql: { beforeBegin: 'SET TRANSACTION READ ONLY' },
  sqlite: {},
  other: undefined,
};

const mysqlDeadlockErrno = 1213;
const mariadbSnapshotConflictErrno = 1020;

const mysqlConflictErrnos: ReadonlySet<unknown> = new Set([
  mysqlDeadlockErrno,
  mariadbSnapshotConflictErrno,
]);

const isMysqlConflict = (error: unknown) =>
  mysqlConflictErrnos.has((error as { errno?: unknown } | undefined)?.errno);

const postgresConflictCodes: ReadonlySet<unknown> = new Set(['40001', '40P01']);

const isPostgresConflict = (error: unknown) =>
  postgresConflictCodes.has((error as { code?: unknown } | undefined)?.code);

const transactionConflictByFamily: Record<Family, (error: unknown) => boolean> = {
  postgres: isPostgresConflict,
  mysql: isMysqlConflict,
  sqlite: () => false,
  other: () => false,
};

const defaultIsolationLevelOf = (type: string, family: Family) => {
  if (type === 'cockroachdb') return 'serializable';

  return defaultIsolationLevelByFamily[family];
};

export interface Dialect {
  type: DatabaseType;
  readOnlyStatements: ReadOnlyStatements | undefined;
  defaultIsolationLevel: IsolationLevel | undefined;
  sharesOneQueryRunner: boolean;
  abortsOnFailedStatement: boolean;
  endsTransactionOnError: ((error: unknown) => boolean) | undefined;
  tracksFailedStatements: boolean;
  isTransactionConflict: (error: unknown) => boolean;
}

const dialects = new WeakMap<DataSource, Dialect>();

const describeDialect = (dataSource: DataSource): Dialect => {
  const { type } = dataSource.options;
  const family = familyOf(type);

  return {
    type,
    readOnlyStatements: readOnlyStatementsByFamily[family],
    defaultIsolationLevel: defaultIsolationLevelOf(type, family),
    sharesOneQueryRunner: family === 'sqlite',
    abortsOnFailedStatement: family === 'postgres',
    endsTransactionOnError: family === 'mysql' ? isMysqlConflict : undefined,
    tracksFailedStatements: family === 'postgres' || family === 'mysql',
    isTransactionConflict: transactionConflictByFamily[family],
  };
};

export const dialectOf = (dataSource: DataSource) => {
  const known = dialects.get(dataSource);
  if (known) return known;

  const dialect = describeDialect(dataSource);
  dialects.set(dataSource, dialect);

  return dialect;
};

interface DataSourceWithItsOwnLevel {
  options: { isolationLevel?: TypeormIsolationLevel };
  driver?: { supportedIsolationLevels?: readonly unknown[] };
}

export const startingIsolationLevelOf = (dataSource: DataSource) => {
  const { options, driver } = dataSource as DataSourceWithItsOwnLevel;
  // TypeORM 0.3 ignores the option; only 1.x drivers have `supportedIsolationLevels`.
  const isAppliedByTypeorm = driver?.supportedIsolationLevels?.includes(options.isolationLevel);
  if (isAppliedByTypeorm) return fromTypeormIsolationLevel(options.isolationLevel);

  return dialectOf(dataSource).defaultIsolationLevel;
};

const typeormIsolationLevels = {
  readUncommitted: 'READ UNCOMMITTED',
  readCommitted: 'READ COMMITTED',
  repeatableRead: 'REPEATABLE READ',
  serializable: 'SERIALIZABLE',
} as const;

export const toTypeormIsolationLevel = (level: IsolationLevel | undefined) =>
  level && typeormIsolationLevels[level];

export type TypeormIsolationLevel = Parameters<QueryRunner['startTransaction']>[0];

const isolationLevelsByTypeormName = new Map<string, IsolationLevel>(
  Object.entries(typeormIsolationLevels).map(([level, typeormName]) => [
    typeormName,
    level as IsolationLevel,
  ]),
);

export const fromTypeormIsolationLevel = (level: TypeormIsolationLevel) => {
  if (level === undefined) return undefined;

  return isolationLevelsByTypeormName.get(level);
};

const transactionQueues = new WeakMap<DataSource, Promise<void>>();

export const waitForTurnToTransact = async (dataSource: DataSource) => {
  const previousTurn = transactionQueues.get(dataSource) ?? Promise.resolve();
  let endTurn = () => {};
  const ownTurn = new Promise<void>((resolve) => {
    endTurn = resolve;
  });
  const queueAfterOwnTurn = previousTurn.then(() => ownTurn);

  transactionQueues.set(dataSource, queueAfterOwnTurn);
  await previousTurn;

  return endTurn;
};

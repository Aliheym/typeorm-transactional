import type { DataSource, QueryRunner, ReplicationMode } from 'typeorm';

import { TransactionConnection } from './connection';
import { dialectOf } from './dialect';
import { CrossDatabaseError, TransactionAlreadyFinishedError } from './errors';
import type { IsolationLevel, TransactionDefaults, TransactionOptions } from './options';
import { defaultsOf, describeDataSource, soleImplicitDataSource } from './registry';
import { markRollbackOnly, type RollbackOnly, type RollbackUnit } from './rollback-unit';

export type Outcome = 'commit' | 'rollback';

export type CreateQueryRunner = (mode?: ReplicationMode) => QueryRunner;

const withoutUndefined = <T extends object>(values: T) => {
  const definedEntries = Object.entries(values).filter(([, value]) => value !== undefined);

  return Object.fromEntries(definedEntries) as T;
};

export const endEach = async <T>(items: Iterable<T>, end: (item: T) => Promise<void>) => {
  let firstFailure: { error: unknown } | undefined;
  for (const item of items) {
    await end(item).catch((error: unknown) => {
      firstFailure ??= { error };
    });
  }

  if (firstFailure) throw firstFailure.error;
};

export class Transaction implements RollbackUnit {
  private readonly connections = new Map<DataSource, TransactionConnection>();
  private readonly ownSettings: TransactionDefaults;
  private finished = false;
  rollbackOnly: RollbackOnly | undefined;

  constructor(
    options: TransactionOptions,
    private claimedBy: DataSource | undefined,
  ) {
    this.ownSettings = withoutUndefined(options);
  }

  get dataSource() {
    return this.claimedBy ?? soleImplicitDataSource();
  }

  get isFinished() {
    return this.finished;
  }

  get transaction() {
    return this;
  }

  get hasConnections() {
    return this.connections.size > 0;
  }

  get settings(): TransactionDefaults {
    const { dataSource } = this;
    if (!dataSource) return this.ownSettings;

    return this.settingsFor(dataSource);
  }

  get isolationLevel(): IsolationLevel | undefined {
    const { dataSource } = this;
    const explicitLevel = this.settings.isolationLevel;
    if (explicitLevel || !dataSource) return explicitLevel;

    return dialectOf(dataSource).defaultIsolationLevel;
  }

  owns(queryRunner: QueryRunner) {
    for (const connection of this.connections.values()) {
      if (connection.owns(queryRunner)) return true;
    }

    return false;
  }

  holdsConnectionOn(dataSource: DataSource) {
    if (this.finished) return false;

    return this.connections.get(dataSource)?.holdsConnection ?? false;
  }

  markRollbackOnly(cause: unknown) {
    markRollbackOnly(this, cause);
  }

  assertNotFinished() {
    if (this.finished) throw new TransactionAlreadyFinishedError();
  }

  queryRunnerFor(dataSource: DataSource, createQueryRunner: CreateQueryRunner): QueryRunner {
    this.assertNotFinished();

    const connection =
      this.connections.get(dataSource) ?? this.connect(dataSource, createQueryRunner);

    return connection.createQueryRunner();
  }

  private connect(dataSource: DataSource, createQueryRunner: CreateQueryRunner) {
    const settings = this.settingsFor(dataSource);
    const usesReplica = settings.replica && dataSource.driver.isReplicated;
    const runner = createQueryRunner(usesReplica ? 'slave' : 'master');

    const connection = new TransactionConnection(this, dataSource, runner, settings);
    this.connections.set(dataSource, connection);

    return connection;
  }

  private settingsFor(dataSource: DataSource): TransactionDefaults {
    return { ...defaultsOf(dataSource), ...this.ownSettings };
  }

  claim(dataSource: DataSource) {
    const owner = this.dataSource;
    const ownedByAnother = owner !== undefined && owner !== dataSource;
    if (ownedByAnother) {
      throw new CrossDatabaseError(describeDataSource(owner), describeDataSource(dataSource));
    }

    this.claimedBy = dataSource;
  }

  async finish(outcome: Outcome) {
    this.finished = true;

    await endEach(this.connections.values(), (connection) => connection.end(outcome));
  }
}

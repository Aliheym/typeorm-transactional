import type { DataSource, QueryRunner, ReplicationMode } from 'typeorm';

import { TransactionConnection } from './connection';
import { CrossDatabaseError, TransactionAlreadyFinishedError } from './errors';
import type { TransactionDefaults, TransactionOptions } from './options';
import { defaultsOf, describeDataSource, soleImplicitDataSource } from './registry';

export type Outcome = 'commit' | 'rollback';

export type CreateQueryRunner = (mode?: ReplicationMode) => QueryRunner;

const withoutUndefined = <T extends object>(values: T) => {
  const definedEntries = Object.entries(values).filter(([, value]) => value !== undefined);

  return Object.fromEntries(definedEntries) as T;
};

const endAll = async (connections: Iterable<TransactionConnection>, outcome: Outcome) => {
  let firstFailure: { error: unknown } | undefined;
  for (const connection of connections) {
    await connection.end(outcome).catch((error: unknown) => {
      firstFailure ??= { error };
    });
  }

  if (firstFailure) throw firstFailure.error;
};

export class Transaction {
  private readonly connections = new Map<DataSource, TransactionConnection>();
  private finished = false;

  constructor(
    private readonly options: TransactionOptions,
    private claimedBy: DataSource | undefined,
  ) {}

  get dataSource() {
    return this.claimedBy ?? soleImplicitDataSource();
  }

  get isFinished() {
    return this.finished;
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
    return { ...defaultsOf(dataSource), ...withoutUndefined(this.options) };
  }

  claim(dataSource: DataSource) {
    const owner = this.dataSource;
    if (owner && owner !== dataSource) {
      throw new CrossDatabaseError(describeDataSource(owner), describeDataSource(dataSource));
    }

    this.claimedBy = dataSource;
  }

  async finish(outcome: Outcome) {
    this.finished = true;

    await endAll(this.connections.values(), outcome);
  }
}

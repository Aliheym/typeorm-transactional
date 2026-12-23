import type { DataSource, QueryRunner, ReplicationMode } from 'typeorm';

import { TransactionConnection } from './connection';
import { startingIsolationLevelOf } from './dialect';
import { endEach } from './end-each';
import { causeChainOf } from './error-causes';
import { CrossDatabaseError, TransactionAlreadyFinishedError } from './errors';
import { HookCollection } from './hook-collection';
import type { IsolationLevel, TransactionDefaults, TransactionOptions } from './options';
import { defaultsOf, describeDataSource, soleImplicitDataSource } from './registry';
import {
  markRollbackOnly,
  type RollbackOnly,
  type RollbackUnit,
  requestRollback,
} from './rollback-unit';
import type { Tolerances } from './tolerances';

export type Outcome = 'commit' | 'rollback';

export type CreateQueryRunner = (mode?: ReplicationMode) => QueryRunner;

export const withoutUnset = <T extends object>(values: T) => {
  const definedEntries = Object.entries(values).filter(
    ([, value]) => value !== undefined && value !== null,
  );

  return Object.fromEntries(definedEntries) as T;
};

const settingsOn = (ownSettings: TransactionDefaults, dataSource: DataSource | undefined) => {
  if (!dataSource) return ownSettings;

  return { ...defaultsOf(dataSource), ...ownSettings };
};

export const settingsForCall = (options: TransactionOptions, dataSource: DataSource | undefined) =>
  settingsOn(withoutUnset(options), dataSource ?? soleImplicitDataSource());

export class Transaction implements RollbackUnit {
  private readonly connections = new Map<DataSource, TransactionConnection>();
  private readonly ownSettings: TransactionDefaults;
  private finished = false;
  private ending: Promise<void> | undefined;
  readonly hooks = new HookCollection();
  rollbackOnly: RollbackOnly | undefined;

  constructor(
    options: TransactionOptions,
    private claimedBy: DataSource | undefined,
    readonly tolerances: Tolerances = {},
  ) {
    this.ownSettings = withoutUnset(options);
  }

  get dataSource() {
    return this.claimedBy ?? soleImplicitDataSource();
  }

  get isFinished() {
    return this.finished;
  }

  get isReleased() {
    return this.finished && !this.holdsAnyConnection;
  }

  get transaction() {
    return this;
  }

  get isUsed() {
    return [...this.connections.values()].some((connection) => connection.isUsed);
  }

  get settings(): TransactionDefaults {
    return settingsOn(this.ownSettings, this.dataSource);
  }

  get isolationLevel(): IsolationLevel | undefined {
    const { dataSource } = this;
    if (!dataSource) return this.ownSettings.isolationLevel;

    return this.isolationLevelOn(dataSource);
  }

  isolationLevelOn(dataSource: DataSource): IsolationLevel | undefined {
    const explicitLevel = this.settingsFor(dataSource).isolationLevel;

    return explicitLevel ?? startingIsolationLevelOf(dataSource);
  }

  owns(queryRunner: QueryRunner) {
    for (const connection of this.connections.values()) {
      if (connection.owns(queryRunner)) return true;
    }

    return false;
  }

  get mayHaveCommitted() {
    return [...this.connections.values()].some((connection) => connection.mayHaveCommitted);
  }

  lostToConflictWith(error: unknown) {
    const causes = causeChainOf(error);
    const connections = [...this.connections.values()];

    return connections.some((connection) => connection.lostToConflictWith(causes));
  }

  get details() {
    const [connection] = this.connections.values();

    return connection?.details;
  }

  private get holdsAnyConnection() {
    return [...this.connections.values()].some(({ holdsConnection }) => holdsConnection);
  }

  holdsConnectionOn(dataSource: DataSource) {
    return this.connections.get(dataSource)?.holdsConnection ?? false;
  }

  markRollbackOnly(cause: unknown, failedCall?: string) {
    markRollbackOnly(this, cause, failedCall);
  }

  requestRollback() {
    requestRollback(this);
  }

  assertNotFinished() {
    if (this.finished) throw new TransactionAlreadyFinishedError();
  }

  queryRunnerFor(dataSource: DataSource, createQueryRunner: CreateQueryRunner): QueryRunner {
    return this.connectionTo(dataSource, createQueryRunner).createQueryRunner();
  }

  exposedQueryRunnerFor(dataSource: DataSource, createQueryRunner: CreateQueryRunner) {
    return this.connectionTo(dataSource, createQueryRunner).exposedQueryRunner;
  }

  private connectionTo(dataSource: DataSource, createQueryRunner: CreateQueryRunner) {
    this.assertNotFinished();

    return this.connections.get(dataSource) ?? this.connect(dataSource, createQueryRunner);
  }

  private connect(dataSource: DataSource, createQueryRunner: CreateQueryRunner) {
    const settings = this.settingsFor(dataSource);
    const usesReplica = settings.replica && settings.readOnly && dataSource.driver.isReplicated;
    const runner = createQueryRunner(usesReplica ? 'slave' : 'master');

    const connection = new TransactionConnection(
      this,
      dataSource,
      runner,
      settings,
      createQueryRunner,
    );
    this.connections.set(dataSource, connection);

    return connection;
  }

  private settingsFor(dataSource: DataSource): TransactionDefaults {
    return settingsOn(this.ownSettings, dataSource);
  }

  claim(dataSource: DataSource) {
    const owner = this.dataSource;
    const ownedByAnother = owner !== undefined && owner !== dataSource;
    if (ownedByAnother) {
      throw new CrossDatabaseError(describeDataSource(owner), describeDataSource(dataSource));
    }

    this.claimedBy = dataSource;
  }

  async waitForEnd() {
    await this.ending?.catch(() => {});
  }

  async finish(outcome: Outcome) {
    this.finished = true;

    this.ending = endEach(this.connections.values(), (connection) => connection.end(outcome));

    try {
      await this.ending;
    } finally {
      this.ending = undefined;
    }
  }
}

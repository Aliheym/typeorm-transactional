import type { DataSource } from 'typeorm';

import { TransactionAlreadyFinishedError } from './errors';
import type { HookCollection } from './hook-collection';
import type { RollbackUnit } from './rollback-unit';
import type { SavepointLayer } from './savepoint-layer';
import type { Transaction } from './transaction';

export type JoinCheck = (transaction: Transaction, dataSource: DataSource) => void;

interface ScopeBase {
  outer: Scope | undefined;
  readonly dataSource: DataSource | undefined;
  readonly joinCheck?: JoinCheck;
}

export interface TransactionScope extends ScopeBase {
  readonly kind: 'transaction';
  readonly transaction: Transaction;
  readonly prefersOuterTransactions: boolean;
}

export interface JoinedScope extends ScopeBase {
  readonly kind: 'joined';
  readonly unit: RollbackUnit;
}

export interface NestedScope extends ScopeBase {
  readonly kind: 'nested';
  readonly layer: SavepointLayer;
}

export interface SuspendedScope extends ScopeBase {
  readonly kind: 'suspended';
  readonly hooks: HookCollection;
}

export type Scope = TransactionScope | JoinedScope | NestedScope | SuspendedScope;

export interface TransactionLookup {
  transaction?: Transaction;
  claimedElsewhere?: DataSource;
}

type Lookup = () => TransactionLookup;

const appliesTo = (scope: Scope, dataSource: DataSource) =>
  scope.dataSource === undefined || scope.dataSource === dataSource;

const consider = (
  transaction: Transaction,
  dataSource: DataSource,
  acceptUnclaimed: boolean,
): TransactionLookup => {
  const owner = transaction.dataSource;
  if (owner === dataSource) return { transaction };

  if (owner !== undefined) return { claimedElsewhere: owner };

  if (acceptUnclaimed) return { transaction };

  return {};
};

const firstFound = (preferred: Lookup, fallback: Lookup): TransactionLookup => {
  const first = preferred();
  if (first.transaction) return first;

  const second = fallback();
  if (second.transaction) return second;

  return { claimedElsewhere: first.claimedElsewhere ?? second.claimedElsewhere };
};

export const findTransaction = (
  scope: Scope | undefined,
  dataSource: DataSource,
  acceptUnclaimed: boolean,
): TransactionLookup => {
  if (!scope) return {};

  const lookOutward = () => findTransaction(scope.outer, dataSource, acceptUnclaimed);
  if (!appliesTo(scope, dataSource)) return lookOutward();

  if (scope.kind === 'suspended') return {};

  if (scope.kind !== 'transaction') return lookOutward();

  const { transaction } = scope;
  const lookHere = () => consider(transaction, dataSource, acceptUnclaimed);
  if (scope.prefersOuterTransactions) return firstFound(lookOutward, lookHere);

  return firstFound(lookHere, lookOutward);
};

const ownsTransaction = (scope: Scope, transaction: Transaction) =>
  scope.kind === 'transaction' && scope.transaction === transaction;

export const savepointLayersFor = (
  scope: Scope | undefined,
  transaction: Transaction,
  dataSource: DataSource,
): SavepointLayer[] => {
  const layers: SavepointLayer[] = [];

  for (let current = scope; current; current = current.outer) {
    if (!appliesTo(current, dataSource)) continue;

    if (current.kind === 'suspended' || ownsTransaction(current, transaction)) break;

    if (current.kind === 'nested') layers.push(current.layer);
  }

  return layers;
};

export const runJoinChecks = (
  scope: Scope | undefined,
  transaction: Transaction,
  dataSource: DataSource,
) => {
  for (let current = scope; current; current = current.outer) {
    if (!appliesTo(current, dataSource)) continue;

    if (ownsTransaction(current, transaction)) return;

    current.joinCheck?.(transaction, dataSource);
  }
};

const isInsideOpenTransaction = (scope: Scope | undefined) => {
  for (let current = scope; current; current = current.outer) {
    if (current.kind === 'transaction' && !current.transaction.isReleased) return true;
  }

  return false;
};

// Without this, a job that schedules its next run from inside its own call keeps every earlier run in memory.
export const detachFromFinishedScopes = (scope: Scope) => {
  if (!isInsideOpenTransaction(scope.outer)) scope.outer = undefined;
};

const isUnusedWrapper = (scope: TransactionScope) =>
  scope.prefersOuterTransactions && !scope.transaction.hasConnections;

const unitOutsideSuspension = (scope: SuspendedScope) => {
  if (!scope.dataSource) return undefined;

  const outerUnit = innermostUnit(scope.outer);
  const suspendsOuterUnit = outerUnit?.transaction.dataSource === scope.dataSource;
  if (suspendsOuterUnit) return undefined;

  return outerUnit;
};

export const innermostUnit = (scope: Scope | undefined): RollbackUnit | undefined => {
  switch (scope?.kind) {
    case undefined:
      return undefined;
    case 'suspended':
      return unitOutsideSuspension(scope);
    case 'transaction':
      if (isUnusedWrapper(scope)) return innermostUnit(scope.outer) ?? scope.transaction;

      return scope.transaction;
    case 'joined':
      return scope.unit;
    case 'nested':
      return scope.layer;
  }
};

export const ownUnit = (scope: Scope | undefined): RollbackUnit | undefined => {
  if (scope?.kind === 'nested') return scope.layer;

  const ownsLiveWrapper = scope?.kind === 'transaction' && !isUnusedWrapper(scope);
  if (!ownsLiveWrapper) return undefined;

  return scope.transaction;
};

export const innermostUnitOn = (
  scope: Scope | undefined,
  dataSource: DataSource,
  acceptUnclaimed: boolean,
): RollbackUnit | undefined => {
  const { transaction } = findTransaction(scope, dataSource, acceptUnclaimed);
  if (!transaction) return undefined;

  const [innermostLayer] = savepointLayersFor(scope, transaction, dataSource);

  return innermostLayer ?? transaction;
};

export const liveUnitOn = (
  scope: Scope | undefined,
  dataSource: DataSource | undefined,
  acceptUnclaimed: boolean,
): RollbackUnit | undefined => {
  const unit = dataSource
    ? innermostUnitOn(scope, dataSource, acceptUnclaimed)
    : innermostUnit(scope);
  if (unit?.isFinished) return undefined;

  return unit;
};

export const isInsideLayer = (scope: Scope | undefined, layer: SavepointLayer) => {
  for (let current = scope; current; current = current.outer) {
    if (current.kind === 'nested' && current.layer === layer) return true;
  }

  return false;
};

export const enclosingTransactionHolds = (
  scope: Scope | undefined,
  dataSource: DataSource,
  blocks: (holder: Transaction) => boolean,
) => {
  for (let current = scope; current; current = current.outer) {
    if (current.kind !== 'transaction') continue;

    const { transaction } = current;
    if (transaction.holdsConnectionOn(dataSource) && blocks(transaction)) return true;
  }

  return false;
};

export const innermostHooks = (scope: Scope | undefined): HookCollection | undefined => {
  if (scope?.kind === 'suspended') return scope.hooks;

  const unit = innermostUnit(scope);
  if (unit?.isFinished) throw new TransactionAlreadyFinishedError();

  return unit?.hooks;
};

import type { DataSource } from 'typeorm';

import type { Transaction } from './transaction';

export interface Scope {
  readonly outer: Scope | undefined;
  readonly dataSource: DataSource | undefined;
  readonly transaction: Transaction | undefined;
}

interface TransactionLookup {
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

  const { transaction } = scope;
  if (!transaction) return {};

  const lookHere = () => consider(transaction, dataSource, acceptUnclaimed);
  const prefersOuterTransactions = scope.dataSource === undefined;
  if (prefersOuterTransactions) return firstFound(lookOutward, lookHere);

  return firstFound(lookHere, lookOutward);
};

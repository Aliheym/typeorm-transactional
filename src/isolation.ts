import { IsolationLevelMismatchError } from './errors';
import type { IsolationLevel } from './options';
import type { Transaction } from './transaction';

const strength: Record<IsolationLevel, number> = {
  readUncommitted: 0,
  readCommitted: 1,
  repeatableRead: 2,
  serializable: 3,
};

interface JoiningCall {
  callName?: string;
  tolerate?: () => void;
}

export const assertJoinableIsolation = (
  requested: IsolationLevel | undefined,
  transaction: Transaction,
  { callName, tolerate }: JoiningCall = {},
) => {
  const active = transaction.isolationLevel;
  if (!requested || !active) return;

  const activeIsWeaker = strength[active] < strength[requested];
  if (!activeIsWeaker) return;

  if (tolerate) return tolerate();

  throw new IsolationLevelMismatchError(requested, active, callName);
};
